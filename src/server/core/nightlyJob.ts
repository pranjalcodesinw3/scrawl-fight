/**
 * SCRAWL BRAWL — nightly bracket orchestration (spec §7). Cron target:
 * POST /internal/jobs/nightly-bracket. Pulls the active roster, seeds a
 * single-elimination bracket (champion auto-seeded #1), resolves every
 * match round-by-round through the real headless sim (core/brawlSim.ts),
 * persists the bracket + replays, crowns the new champion, and auto-posts
 * a results comment. Pure tick-stepping with no wall-clock waits, so total
 * runtime scales with tick count, not simulated seconds.
 */
import { reddit } from "@devvit/web/server";
import { T3 } from "@devvit/shared-types/tid.js";
import type { Bracket, BracketMatch, Fighter } from "../../shared/types";
import { hashString, mulberry32 } from "../../shared/rng";
import { DECISIVE_RINGOUT_MS, MIN_BRACKET_FIGHTERS } from "../../shared/constants";
import { buildFirstRound, buildNextRound, isRoundComplete, seedSlots } from "./bracket";
import { simulateFight } from "./brawlSim";
import {
  getChampionId,
  getFightersBulk,
  getMainPostId,
  recordMatchOutcome,
  rosterIds,
  saveBracket,
  saveFightReplay,
  setChampion,
  todayUtc,
} from "./redis";
import { ensureSeedFighters } from "./seedFighters";

export interface NightlyJobResult {
  ok: true;
  skipped: boolean;
  date: string;
  fightersConsidered: number;
  matchesResolved: number;
  champion?: string;
  commentPosted: boolean;
}

async function resolveMatch(match: BracketMatch, fighters: Record<string, Fighter>): Promise<void> {
  if (match.bye || match.winner !== undefined) return;
  const a = match.fighterA ? fighters[match.fighterA] : undefined;
  const b = match.fighterB ? fighters[match.fighterB] : undefined;
  if (!a || !b) {
    // one side vanished (data inconsistency) — treat as a bye for whichever survives.
    match.bye = true;
    match.winner = a?.drawingId ?? b?.drawingId;
    return;
  }
  const replay = simulateFight(a, b, match.matchId);
  await saveFightReplay(replay);
  await recordMatchOutcome(replay.result.winner, replay.result.loser);
  match.winner = replay.result.winner;
  match.marginType = replay.result.marginType;
  match.replayId = replay.matchId;
  match.durationMs = replay.result.durationMs;
}

function verdictPhrase(marginType: "ringout" | "timeout", durationMs: number): string {
  if (marginType === "ringout" && durationMs < DECISIVE_RINGOUT_MS) return "obliterated";
  if (marginType === "ringout") return "shoved out";
  return "narrowly nudged out on the clock";
}

async function postNightlyComment(bracket: Bracket, fighters: Record<string, Fighter>): Promise<boolean> {
  const postId = await getMainPostId();
  if (!postId) return false;

  const finalRound = bracket.rounds[bracket.rounds.length - 1];
  const finalMatch = finalRound?.[0];
  const championId = bracket.champion;
  if (!finalMatch || !championId) return false;

  const champion = fighters[championId];
  const loserId = finalMatch.fighterA === championId ? finalMatch.fighterB : finalMatch.fighterA;
  const loser = loserId ? fighters[loserId] : undefined;
  const totalMatches = bracket.rounds.reduce((n, r) => n + r.filter((m) => !m.bye).length, 0);

  let body: string;
  if (!finalMatch.bye && champion && loser && finalMatch.marginType) {
    const verb = verdictPhrase(finalMatch.marginType, finalMatch.durationMs ?? 0);
    body =
      `Tonight's Scroll Fighter bracket is settled. **${champion.nickname}** claims the throne, ` +
      `${verb} **${loser.nickname}** in the final. ${totalMatches} scrawl${totalMatches === 1 ? "" : "s"} clashed ` +
      `across ${bracket.rounds.length} round${bracket.rounds.length === 1 ? "" : "s"} tonight. Defend your throne tomorrow night.`;
  } else if (champion) {
    body = `Tonight's Scroll Fighter bracket is settled. **${champion.nickname}** enters as the sole defending champion. Bring a challenger tomorrow night.`;
  } else {
    return false;
  }

  try {
    await reddit.submitComment({ id: T3(postId), text: body, runAs: "APP" });
    return true;
  } catch (err) {
    console.error("[nightlyJob] failed to post results comment:", err);
    return false;
  }
}

export async function runNightlyBracket(): Promise<NightlyJobResult> {
  const date = todayUtc();
  // Top up AI ink before sampling the roster so empty nights still settle.
  await ensureSeedFighters(4);
  const [roster, championId] = await Promise.all([rosterIds(), getChampionId()]);

  const poolSet = new Set<string>(roster);
  if (championId) poolSet.add(championId);
  const fighterIds = Array.from(poolSet);

  if (fighterIds.length < MIN_BRACKET_FIGHTERS) {
    return { ok: true, skipped: true, date, fightersConsidered: fighterIds.length, matchesResolved: 0, commentPosted: false };
  }

  const seed = hashString(date);
  const rng = mulberry32(seed);
  const slots = seedSlots(fighterIds, championId, rng);

  const fighters = await getFightersBulk(fighterIds);

  const rounds: BracketMatch[][] = [buildFirstRound(date, slots)];
  let matchesResolved = 0;

  for (let round = 1; ; round++) {
    const current = rounds[round - 1]!;
    for (const match of current) {
      const before = match.winner;
      await resolveMatch(match, fighters);
      if (before === undefined && match.winner !== undefined && !match.bye) matchesResolved++;
    }
    if (!isRoundComplete(current)) break; // defensive: should never happen, resolveMatch is total
    if (current.length <= 1) break;
    rounds.push(buildNextRound(date, current, round + 1));
  }

  const finalRound = rounds[rounds.length - 1];
  const champion = finalRound?.[0]?.winner;

  const bracket: Bracket = {
    date,
    seed,
    rounds,
    resolved: true,
    ...(championId !== undefined ? { championEntering: championId } : {}),
    ...(champion !== undefined ? { champion } : {}),
  };
  await saveBracket(bracket);
  if (champion) await setChampion(champion);

  const commentPosted = await postNightlyComment(bracket, fighters);

  return {
    ok: true,
    skipped: false,
    date,
    fightersConsidered: fighterIds.length,
    matchesResolved,
    ...(champion !== undefined ? { champion } : {}),
    commentPosted,
  };
}
