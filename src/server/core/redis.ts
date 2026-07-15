/**
 * SCRAWL BRAWL — Redis schema layer (spec §9). Devvit Redis supports hashes,
 * sorted sets, and key-value ONLY — no sAdd/sCard. Sets are emulated with
 * hSet+hLen/hKeys/hDel throughout this file, exactly as spec'd.
 *
 * This module owns every read/write of scrawl:* keys; no other server file
 * should touch redis directly.
 */
import { redis } from "@devvit/web/server";
import type { ZMember } from "@devvit/redis";
import type { Bracket, Fighter, FightReplay } from "../../shared/types";
import { BRACKET_TTL_S, FIGHT_REPLAY_TTL_S, SUBMISSION_TTL_S } from "../../shared/constants";

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export function todayUtc(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

// ---------------------------------------------------------------------------
// Key builders (spec §9)
// ---------------------------------------------------------------------------

export const PENDING_KEY = "scrawl:pending";
export const ROSTER_ACTIVE_KEY = "scrawl:roster:active";
export const CHAMPION_KEY = "scrawl:champion";
export const LEADERBOARD_KEY = "scrawl:leaderboard";
export const MAIN_POST_ID_KEY = "scrawl:mainPostId";
export const LATEST_BRACKET_DATE_KEY = "scrawl:latestBracketDate";

export const fighterKey = (drawingId: string): string => `scrawl:fighter:${drawingId}`;
/** Latest drawingId for a Reddit user (grudge / exhibition spars). */
export const userFighterKey = (userId: string): string => `scrawl:userFighter:${userId.toLowerCase()}`;
export const bracketKey = (date: string): string => `scrawl:bracket:${date}`;
export const fightReplayKey = (matchId: string): string => `scrawl:replay:${matchId}`;
export const submissionsKey = (date: string): string => `scrawl:submissions:${date}`;

// ---------------------------------------------------------------------------
// Pending queue (spec §9 scrawl:pending)
// ---------------------------------------------------------------------------

export interface PendingEntry {
  drawingId: string;
  userId: string;
  submittedAt: number;
  strokeCount: number;
  rasterHash: string;
}

export async function addPending(entry: PendingEntry): Promise<void> {
  await redis.hSet(PENDING_KEY, { [entry.drawingId]: JSON.stringify(entry) });
}

export async function getPending(drawingId: string): Promise<PendingEntry | undefined> {
  const raw = await redis.hGet(PENDING_KEY, drawingId);
  return raw ? (JSON.parse(raw) as PendingEntry) : undefined;
}

export async function getAllPending(): Promise<PendingEntry[]> {
  const all = await redis.hGetAll(PENDING_KEY);
  return Object.values(all).map((raw) => JSON.parse(raw) as PendingEntry);
}

export async function removePending(drawingId: string): Promise<void> {
  await redis.hDel(PENDING_KEY, [drawingId]);
}

// ---------------------------------------------------------------------------
// Fighters (spec §9 scrawl:fighter:{drawingId})
// ---------------------------------------------------------------------------

function encodeFighter(f: Fighter): Record<string, string> {
  return {
    userId: f.userId,
    nickname: f.nickname,
    vertices: JSON.stringify(f.vertices),
    mass: String(f.stats.mass),
    reach: String(f.stats.reach),
    staminaCap: String(f.stats.staminaCap),
    critChance: String(f.stats.critChance),
    strokeCount: String(f.strokeCount),
    wins: String(f.wins),
    losses: String(f.losses),
    createdAt: String(f.createdAt),
  };
}

function decodeFighter(drawingId: string, h: Record<string, string>): Fighter {
  return {
    drawingId,
    userId: h.userId ?? "",
    nickname: h.nickname ?? drawingId,
    vertices: JSON.parse(h.vertices ?? "[]") as Fighter["vertices"],
    stats: {
      mass: Number(h.mass ?? "0"),
      reach: Number(h.reach ?? "0"),
      staminaCap: Number(h.staminaCap ?? "0"),
      critChance: Number(h.critChance ?? "0"),
    },
    strokeCount: Number(h.strokeCount ?? "0"),
    wins: Number(h.wins ?? "0"),
    losses: Number(h.losses ?? "0"),
    createdAt: Number(h.createdAt ?? "0"),
  };
}

export async function saveFighter(fighter: Fighter): Promise<void> {
  await redis.hSet(fighterKey(fighter.drawingId), encodeFighter(fighter));
  // Index latest fighter by username for grudge matches (case-insensitive key).
  if (fighter.userId && !fighter.userId.startsWith("ai_")) {
    await redis.set(userFighterKey(fighter.userId), fighter.drawingId);
  }
}

export async function getLatestFighterIdForUser(userId: string): Promise<string | undefined> {
  return redis.get(userFighterKey(userId));
}

export async function getLatestFighterForUser(userId: string): Promise<Fighter | undefined> {
  const id = await getLatestFighterIdForUser(userId);
  if (!id) return undefined;
  return getFighter(id);
}

export async function getFighter(drawingId: string): Promise<Fighter | undefined> {
  const h = await redis.hGetAll(fighterKey(drawingId));
  if (!h || Object.keys(h).length === 0) return undefined;
  return decodeFighter(drawingId, h);
}

export async function deleteFighter(drawingId: string): Promise<void> {
  await redis.del(fighterKey(drawingId));
}

export async function getFightersBulk(drawingIds: string[]): Promise<Record<string, Fighter>> {
  const out: Record<string, Fighter> = {};
  await Promise.all(
    drawingIds.map(async (id) => {
      const f = await getFighter(id);
      if (f) out[id] = f;
    })
  );
  return out;
}

export async function recordMatchOutcome(winnerId: string, loserId: string): Promise<void> {
  const [winner, loser] = await Promise.all([getFighter(winnerId), getFighter(loserId)]);
  if (winner) {
    winner.wins += 1;
    await saveFighter(winner);
    await setLeaderboardScore(winner.drawingId, winner.wins);
  }
  if (loser) {
    loser.losses += 1;
    await saveFighter(loser);
  }
}

// ---------------------------------------------------------------------------
// Roster (spec §9 scrawl:roster:active — set emulation via hash)
// ---------------------------------------------------------------------------

export async function addToRoster(drawingId: string): Promise<void> {
  await redis.hSet(ROSTER_ACTIVE_KEY, { [drawingId]: "1" });
}

export async function removeFromRoster(drawingId: string): Promise<void> {
  await redis.hDel(ROSTER_ACTIVE_KEY, [drawingId]);
}

export async function rosterIds(): Promise<string[]> {
  return redis.hKeys(ROSTER_ACTIVE_KEY);
}

export async function rosterSize(): Promise<number> {
  return redis.hLen(ROSTER_ACTIVE_KEY);
}

// ---------------------------------------------------------------------------
// Champion + leaderboard (spec §9)
// ---------------------------------------------------------------------------

export async function setChampion(drawingId: string): Promise<void> {
  await redis.set(CHAMPION_KEY, drawingId);
}

export async function getChampionId(): Promise<string | undefined> {
  return redis.get(CHAMPION_KEY);
}

export async function setLeaderboardScore(drawingId: string, wins: number): Promise<void> {
  const member: ZMember = { member: drawingId, score: wins };
  await redis.zAdd(LEADERBOARD_KEY, member);
}

export async function topLeaderboard(n: number): Promise<{ member: string; score: number }[]> {
  return redis.zRange(LEADERBOARD_KEY, 0, n - 1, { by: "rank", reverse: true });
}

// ---------------------------------------------------------------------------
// Daily submission rate limit (spec §8: 1/user/day)
// ---------------------------------------------------------------------------

export async function hasSubmittedToday(userId: string, d = todayUtc()): Promise<boolean> {
  const v = await redis.hGet(submissionsKey(d), userId);
  return v !== undefined;
}

export async function markSubmittedToday(userId: string, d = todayUtc()): Promise<void> {
  await redis.hSet(submissionsKey(d), { [userId]: "1" });
  await redis.expire(submissionsKey(d), SUBMISSION_TTL_S);
}

// ---------------------------------------------------------------------------
// Bracket + fight replays (spec §9)
// ---------------------------------------------------------------------------

export async function saveBracket(bracket: Bracket): Promise<void> {
  await redis.set(bracketKey(bracket.date), JSON.stringify(bracket), {
    expiration: new Date(Date.now() + BRACKET_TTL_S * 1000),
  });
  await redis.set(LATEST_BRACKET_DATE_KEY, bracket.date);
}

export async function getBracket(date: string): Promise<Bracket | undefined> {
  const raw = await redis.get(bracketKey(date));
  return raw ? (JSON.parse(raw) as Bracket) : undefined;
}

export async function getLatestBracketDate(): Promise<string | undefined> {
  return redis.get(LATEST_BRACKET_DATE_KEY);
}

export async function saveFightReplay(replay: FightReplay): Promise<void> {
  await redis.set(fightReplayKey(replay.matchId), JSON.stringify(replay), {
    expiration: new Date(Date.now() + FIGHT_REPLAY_TTL_S * 1000),
  });
}

export async function getFightReplay(matchId: string): Promise<FightReplay | undefined> {
  const raw = await redis.get(fightReplayKey(matchId));
  return raw ? (JSON.parse(raw) as FightReplay) : undefined;
}

// ---------------------------------------------------------------------------
// Main post (comment target for the nightly auto-posted bracket results)
// ---------------------------------------------------------------------------

export async function setMainPostId(postId: string): Promise<void> {
  await redis.set(MAIN_POST_ID_KEY, postId);
}

export async function getMainPostId(): Promise<string | undefined> {
  return redis.get(MAIN_POST_ID_KEY);
}
