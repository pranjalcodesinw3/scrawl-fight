/**
 * SCRAWL BRAWL — cold-start AI roster. Empty nights and day-1 demo posts
 * still need a floor of fighters so the nightly bracket can settle.
 * Idempotent: reuses d_ai_seed_* ids and only tops up to minCount.
 */
import type { Fighter, Vertex } from "../../shared/types";
import { FOOTPRINT } from "../../shared/constants";
import { addToRoster, getChampionId, getFighter, rosterSize, saveFighter, setChampion } from "./redis";

const SEED_NICKS = [
  "Blobbot",
  "Inklet",
  "Smudge",
  "Scrib",
  "Dotty",
  "Scratchy",
  "Puddle",
  "Wiggle",
] as const;

/** Regular N-gon scaled into FOOTPRINT (same space as traced fighters). */
function regularPoly(n: number, radius = FOOTPRINT * 0.42, jitter = 0): Vertex[] {
  const verts: Vertex[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const r = radius * (1 + jitter * Math.sin(i * 2.7));
    verts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return verts;
}

function starPoly(spikes = 5, outer = FOOTPRINT * 0.44, inner = FOOTPRINT * 0.2): Vertex[] {
  const verts: Vertex[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    verts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return verts;
}

function lShapePoly(): Vertex[] {
  const s = FOOTPRINT * 0.38;
  return [
    [-s, -s],
    [-s * 0.15, -s],
    [-s * 0.15, s * 0.15],
    [s, s * 0.15],
    [s, s],
    [-s, s],
  ];
}

function makeSeedVertices(index: number): Vertex[] {
  switch (index % 8) {
    case 0:
      return regularPoly(12, FOOTPRINT * 0.4, 0.08);
    case 1:
      return regularPoly(3, FOOTPRINT * 0.45, 0);
    case 2:
      return starPoly(5);
    case 3:
      return lShapePoly();
    case 4:
      return regularPoly(6, FOOTPRINT * 0.42, 0.05);
    case 5:
      return regularPoly(4, FOOTPRINT * 0.4, 0.12);
    case 6:
      return starPoly(6, FOOTPRINT * 0.42, FOOTPRINT * 0.18);
    default:
      return regularPoly(8, FOOTPRINT * 0.38, 0.15);
  }
}

function makeSeedStats(index: number): Fighter["stats"] {
  // Spread mass/reach so seed matches feel different (not clones).
  const mass = 8 + (index % 5) * 2.2;
  const reach = 32 + (index % 4) * 6;
  const staminaCap = 70 + (index % 6) * 12;
  const critChance = Math.min(0.12, 0.02 + (index % 3) * 0.03);
  return { mass, reach, staminaCap, critChance };
}

export function buildSeedFighter(index: number): Fighter {
  const nick = SEED_NICKS[index % SEED_NICKS.length] ?? `Bot${index}`;
  const drawingId = `d_ai_seed_${index}`;
  return {
    drawingId,
    userId: `ai_seed_${index}`,
    nickname: nick,
    vertices: makeSeedVertices(index),
    stats: makeSeedStats(index),
    strokeCount: 4 + (index % 8),
    wins: 0,
    losses: 0,
    createdAt: Date.now(),
  };
}

/**
 * Ensure at least `minCount` fighters sit on the active roster.
 * Creates missing AI seeds and re-adds existing seed ids to the roster.
 * If the throne is empty, seats seed #0 so day-1 players still spar same session.
 * Returns how many new fighters were written (not how many re-rostered).
 */
export async function ensureSeedFighters(minCount = 4): Promise<number> {
  const target = Math.max(2, Math.min(16, Math.floor(minCount)));
  let size = await rosterSize();
  let created = 0;

  if (size < target) {
    for (let i = 0; i < 16 && size < target; i++) {
      const id = `d_ai_seed_${i}`;
      const existing = await getFighter(id);
      if (!existing) {
        await saveFighter(buildSeedFighter(i));
        created += 1;
      }
      await addToRoster(id);
      size = await rosterSize();
    }
  }

  // Provisional throne: empty nights still offer a live spar vs Blobbot.
  const champId = await getChampionId();
  if (!champId) {
    const seed0 = "d_ai_seed_0";
    let seed = await getFighter(seed0);
    if (!seed) {
      seed = buildSeedFighter(0);
      await saveFighter(seed);
      created += 1;
    }
    await addToRoster(seed0);
    await setChampion(seed0);
  }

  return created;
}
