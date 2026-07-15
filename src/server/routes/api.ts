/**
 * SCRAWL BRAWL — the spec §10 endpoints. Tracing/stat derivation and
 * moderation gating are server-authoritative; the client never uploads a
 * finished fighter, only raw strokes + a raster mask.
 */
import { Hono } from "hono";
import type { Context as HonoContext } from "hono";
import { randomUUID } from "node:crypto";
import { context, reddit } from "@devvit/web/server";
import type { DrawSubmission, Fighter } from "../../shared/types";
import { hashString } from "../../shared/rng";
import { traceToVertices } from "../../shared/trace";
import { MAX_DRAW_PAYLOAD_BYTES, RASTER_SIZE } from "../../shared/constants";
import { heuristicFilter, unpackMask, validateSubmissionShape } from "../core/moderation";
import { critChanceFromStrokes } from "../core/stats";
import {
  addPending,
  getBracket,
  getChampionId,
  getFightersBulk,
  getFighter,
  getFightReplay,
  getLatestBracketDate,
  getLatestFighterForUser,
  hasSubmittedToday,
  markSubmittedToday,
  rosterSize,
  saveFighter,
} from "../core/redis";
import { loadSnooCrest } from "../core/crest";
import { friendChallengeLine } from "../../shared/crest";
import { ensureSeedFighters } from "../core/seedFighters";

export const api = new Hono();

function reject(c: HonoContext, reason: string, status: 422 | 400 | 401 | 404 = 422) {
  return c.json({ ok: false, reason }, status);
}

async function requireUsername(): Promise<string | undefined> {
  if (context.username) return context.username;
  try {
    const u = await reddit.getCurrentUsername();
    return u ?? undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// GET /api/init — bootstrap for splash.html + game.html
// ---------------------------------------------------------------------------

api.get("/init", async (c) => {
  const username = (await requireUsername()) ?? null;
  // Cold start: keep a floor of AI ink so empty nights still brawl.
  await ensureSeedFighters(4);
  const [championId, latestBracketDate, roster] = await Promise.all([
    getChampionId(),
    getLatestBracketDate(),
    rosterSize(),
  ]);
  const champion = championId ? await getFighter(championId) : undefined;
  const submittedToday = username ? await hasSubmittedToday(username) : false;
  const crest = username ? await loadSnooCrest(username) : undefined;
  const championCrest =
    champion?.userId && !champion.userId.startsWith("ai_")
      ? await loadSnooCrest(champion.userId)
      : undefined;

  return c.json({
    username,
    hasSubmittedToday: submittedToday,
    ...(champion ? { champion } : {}),
    ...(latestBracketDate ? { latestBracketDate } : {}),
    rosterSize: roster,
    ...(crest ? { crest } : {}),
    ...(championCrest ? { championCrest } : {}),
  });
});

// ---------------------------------------------------------------------------
// POST /api/share — post fight poster / entry brag as a feed comment
// ---------------------------------------------------------------------------

api.post("/share", async (c) => {
  const username = await requireUsername();
  if (!username) return reject(c, "UNAUTHENTICATED", 401);
  if (!context.postId) return reject(c, "NO_POST_CONTEXT", 400);

  let body: { text?: string };
  try {
    body = (await c.req.json()) as { text?: string };
  } catch {
    return reject(c, "BAD_JSON", 400);
  }
  const text = (body.text ?? "").trim().slice(0, 900);
  if (!text) return reject(c, "MISSING_TEXT", 400);

  try {
    const comment = await reddit.submitComment({ id: context.postId, text });
    return c.json({ ok: true as const, commentId: comment.id });
  } catch (err) {
    console.error("[share] submitComment failed:", err);
    return reject(c, "SHARE_FAILED", 422);
  }
});

// ---------------------------------------------------------------------------
// POST /api/challenge — dare a friend to draw a fighter and spar
// ---------------------------------------------------------------------------

api.post("/challenge", async (c) => {
  const username = await requireUsername();
  if (!username) return reject(c, "UNAUTHENTICATED", 401);
  let body: { targetUsername?: string };
  try {
    body = (await c.req.json()) as { targetUsername?: string };
  } catch {
    return reject(c, "BAD_JSON", 400);
  }
  const target = (body.targetUsername ?? "").trim().replace(/^u\//i, "");
  if (!target || !/^[A-Za-z0-9_-]{2,32}$/.test(target)) return reject(c, "BAD_USERNAME", 400);
  if (target.toLowerCase() === username.toLowerCase()) return reject(c, "SELF_CHALLENGE", 400);

  const [me, them] = await Promise.all([loadSnooCrest(username), loadSnooCrest(target)]);
  const text = friendChallengeLine({
    game: "Scroll Fighter",
    challenger: username,
    target,
    hook: `Draw a fighter tonight and spar me. ${me.renownLabel} ink vs ${them.renownLabel}. Winner owns the feed.`,
  });

  let commentId: string | null = null;
  if (context.postId) {
    try {
      const comment = await reddit.submitComment({ id: context.postId, text });
      commentId = comment.id;
    } catch (err) {
      console.error("[challenge] submitComment failed:", err);
    }
  }

  return c.json({ ok: true as const, me, them, text, commentId });
});

// ---------------------------------------------------------------------------
// POST /api/draw — trace, derive stats, enqueue for moderation (spec §4-§8)
// ---------------------------------------------------------------------------

api.post("/draw", async (c) => {
  const username = await requireUsername();
  if (!username) return reject(c, "UNAUTHENTICATED", 401);

  const raw = await c.req.text();
  if (raw.length > MAX_DRAW_PAYLOAD_BYTES) return reject(c, "PAYLOAD_TOO_LARGE");

  let body: DrawSubmission;
  try {
    body = JSON.parse(raw) as DrawSubmission;
  } catch {
    return reject(c, "BAD_JSON", 400);
  }

  const shapeCheck = validateSubmissionShape(body);
  if (!shapeCheck.ok) return reject(c, shapeCheck.reason);

  if (await hasSubmittedToday(username)) return reject(c, "ALREADY_SUBMITTED_TODAY");

  const mask = unpackMask(body.mask, RASTER_SIZE, RASTER_SIZE);
  const heuristicCheck = heuristicFilter(mask, RASTER_SIZE, RASTER_SIZE);
  if (!heuristicCheck.ok) return reject(c, heuristicCheck.reason);

  const strokeCount = body.strokes.length;
  const traced = traceToVertices(mask, RASTER_SIZE, RASTER_SIZE, strokeCount);
  const critChance = critChanceFromStrokes(strokeCount);

  const drawingId = `d_${randomUUID()}`;
  // Quotable fighter name: Reddit handle, not username-a3f2 bug-report IDs (critics).
  const fighter: Fighter = {
    drawingId,
    userId: username,
    nickname: username.slice(0, 20),
    vertices: traced.vertices,
    stats: {
      mass: traced.mass,
      reach: traced.reach,
      staminaCap: traced.stamina,
      critChance,
    },
    strokeCount,
    wins: 0,
    losses: 0,
    createdAt: Date.now(),
  };

  await saveFighter(fighter);
  await markSubmittedToday(username);
  await addPending({
    drawingId,
    userId: username,
    submittedAt: fighter.createdAt,
    strokeCount,
    rasterHash: String(hashString(body.mask)),
  });

  return c.json({ ok: true, drawingId, fighter, pendingReview: true });
});

// ---------------------------------------------------------------------------
// GET /api/fighter/:drawingId
// ---------------------------------------------------------------------------

api.get("/fighter/:drawingId", async (c) => {
  const id = c.req.param("drawingId");
  const fighter = await getFighter(id);
  if (!fighter) return reject(c, "FIGHTER_NOT_FOUND", 404);
  return c.json({ ok: true, fighter });
});

// ---------------------------------------------------------------------------
// GET /api/fighter-by-user/:username — latest ink for grudge / exhibition
// ---------------------------------------------------------------------------

api.get("/fighter-by-user/:username", async (c) => {
  const name = c.req.param("username").trim().replace(/^u\//i, "");
  if (!name || !/^[A-Za-z0-9_-]{2,32}$/.test(name)) return reject(c, "BAD_USERNAME", 400);
  const fighter = await getLatestFighterForUser(name);
  if (!fighter) return reject(c, "FIGHTER_NOT_FOUND", 404);
  return c.json({ ok: true, fighter });
});

// ---------------------------------------------------------------------------
// POST /api/grudge — both fighters for live exhibition spar (same session)
// ---------------------------------------------------------------------------

api.post("/grudge", async (c) => {
  const username = await requireUsername();
  if (!username) return reject(c, "UNAUTHENTICATED", 401);
  let body: { targetUsername?: string };
  try {
    body = (await c.req.json()) as { targetUsername?: string };
  } catch {
    return reject(c, "BAD_JSON", 400);
  }
  const target = (body.targetUsername ?? "").trim().replace(/^u\//i, "");
  if (!target || !/^[A-Za-z0-9_-]{2,32}$/.test(target)) return reject(c, "BAD_USERNAME", 400);
  if (target.toLowerCase() === username.toLowerCase()) return reject(c, "SELF_GRUDGE", 400);

  const [me, them] = await Promise.all([
    getLatestFighterForUser(username),
    getLatestFighterForUser(target),
  ]);
  if (!me) return reject(c, "YOU_NEED_A_FIGHTER", 404);
  if (!them) return reject(c, "FRIEND_NO_FIGHTER", 404);

  return c.json({ ok: true as const, me, them });
});

// ---------------------------------------------------------------------------
// GET /api/bracket/:date  ("latest" resolves to the most recent bracket)
// ---------------------------------------------------------------------------

api.get("/bracket/:date", async (c) => {
  const param = c.req.param("date");
  const date = param === "latest" ? await getLatestBracketDate() : param;
  if (!date) return reject(c, "NO_BRACKET_YET", 404);

  const bracket = await getBracket(date);
  if (!bracket) return reject(c, "BRACKET_NOT_FOUND", 404);

  const ids = new Set<string>();
  for (const round of bracket.rounds) {
    for (const m of round) {
      if (m.fighterA) ids.add(m.fighterA);
      if (m.fighterB) ids.add(m.fighterB);
      if (m.winner) ids.add(m.winner);
    }
  }
  const fighters = await getFightersBulk(Array.from(ids));

  return c.json({ ok: true, bracket, fighters });
});

// ---------------------------------------------------------------------------
// GET /api/replay/:matchId
// ---------------------------------------------------------------------------

api.get("/replay/:matchId", async (c) => {
  const matchId = c.req.param("matchId");
  const replay = await getFightReplay(matchId);
  if (!replay) return reject(c, "REPLAY_NOT_FOUND", 404);

  const [fighterA, fighterB] = await Promise.all([getFighter(replay.fighterA), getFighter(replay.fighterB)]);
  if (!fighterA || !fighterB) return reject(c, "FIGHTER_NOT_FOUND", 404);

  return c.json({ ok: true, replay, fighterA, fighterB });
});
