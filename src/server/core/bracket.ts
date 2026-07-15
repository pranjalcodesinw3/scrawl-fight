/**
 * SCRAWL BRAWL — bracket seeding and round pairing (spec §7). Pure,
 * redis-free structural logic so it's independently testable; the nightly
 * orchestration (redis reads/writes, running the sim, posting the comment)
 * lives in core/nightlyJob.ts.
 */
import type { BracketMatch } from "../../shared/types";
import { seededShuffle } from "../../shared/rng";
import { MAX_BRACKET_FIGHTERS, MIN_BRACKET_FIGHTERS } from "../../shared/constants";

export function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/**
 * Deterministically fills bracket slots: champion (if present in the pool)
 * always seed #1. When the eligible pool exceeds MAX_BRACKET_FIGHTERS, the
 * non-champion slots are a seeded-random sample of the FULL pool (not a
 * fixed prefix) so every approved fighter has an equal nightly chance once
 * the all-time roster grows past the cap — a fixed `.slice(0, N)` on
 * insertion-ordered fighterIds would permanently exclude every fighter
 * approved after the Nth, silently killing the "every scrawl gets to brawl"
 * hook for late joiners.
 */
export function seedSlots(fighterIds: string[], championId: string | undefined, rng: () => number): (string | undefined)[] {
  const championInPool = championId !== undefined && fighterIds.includes(championId);
  const restAll = fighterIds.filter((id) => id !== championId);
  const shuffledAll = seededShuffle(restAll, rng);
  const restCapacity = Math.max(0, MAX_BRACKET_FIGHTERS - (championInPool ? 1 : 0));
  const rest = shuffledAll.slice(0, restCapacity);

  const total = rest.length + (championInPool ? 1 : 0);
  const size = nextPow2(Math.max(MIN_BRACKET_FIGHTERS, total));
  const slots = new Array<string | undefined>(size).fill(undefined);

  let idx = 0;
  if (championInPool) {
    slots[0] = championId;
    idx = 1;
  }
  for (const f of rest) {
    if (idx >= size) break;
    slots[idx++] = f;
  }
  return slots;
}

function matchId(date: string, round: number, slot: number): string {
  return `${date}-r${round}-s${slot}`;
}

/** Round-1 pairing straight from seeded slots. Byes (missing opponent) resolve instantly. */
export function buildFirstRound(date: string, slots: (string | undefined)[]): BracketMatch[] {
  const matches: BracketMatch[] = [];
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    matches.push(pairSlot(date, 1, i / 2, a, b));
  }
  return matches;
}

/** Pairs the previous round's winners into the next round. */
export function buildNextRound(date: string, prevRound: BracketMatch[], round: number): BracketMatch[] {
  const matches: BracketMatch[] = [];
  for (let i = 0; i < prevRound.length; i += 2) {
    const a = prevRound[i]?.winner;
    const b = prevRound[i + 1]?.winner;
    matches.push(pairSlot(date, round, i / 2, a, b));
  }
  return matches;
}

function pairSlot(date: string, round: number, slot: number, a: string | undefined, b: string | undefined): BracketMatch {
  const id = matchId(date, round, slot);
  if (a !== undefined && b !== undefined) {
    return { matchId: id, round, slot, fighterA: a, fighterB: b, bye: false };
  }
  // exactly one present (or neither) — bye. A lone present fighter auto-advances.
  const survivor = a ?? b;
  return {
    matchId: id,
    round,
    slot,
    fighterA: a,
    fighterB: b,
    bye: true,
    winner: survivor,
  };
}

export function isRoundComplete(round: BracketMatch[]): boolean {
  return round.every((m) => m.bye || m.winner !== undefined);
}
