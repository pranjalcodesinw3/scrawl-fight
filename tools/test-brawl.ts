/**
 * SCRAWL BRAWL — self-test (mandatory verification for the tracing pipeline
 * and the headless fight sim). Feeds 3 synthetic bitmaps (a blob, an
 * L-shape, a spiky star) through traceToVertices and asserts a valid,
 * non-self-intersecting body with sane stats is always produced; then runs
 * one full 2-fighter sumo match twice and asserts a deterministic winner,
 * a clean replay round-trip, and a packed size under budget.
 *
 * Run: ./node_modules/.bin/tsx tools/test-brawl.ts
 */
import { isSimplePolygon, traceToVertices } from "../src/shared/trace";
import type { Fighter } from "../src/shared/types";
import {
  MASS_MAX,
  MASS_MIN,
  MAX_FIGHT_REPLAY_BYTES,
  REACH_MAX,
  REACH_MIN,
  STAMINA_MAX,
  STAMINA_MIN,
} from "../src/shared/constants";
import { packedSize, unpackFrames } from "../src/shared/replayCodec";
import { simulateFight } from "../src/server/core/brawlSim";

const W = 128;
const H = 128;

let failures = 0;
function assert(cond: boolean, label: string): void {
  console.log(`  ${cond ? "PASS" : "FAIL"} — ${label}`);
  if (!cond) failures++;
}

// ---------------------------------------------------------------------------
// Synthetic bitmap generators
// ---------------------------------------------------------------------------

function blobBitmap(): Uint8Array {
  const bmp = new Uint8Array(W * H);
  const cx = W / 2;
  const cy = H / 2;
  const r = 36;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - cx;
      const dy = y - cy;
      // mild irregularity so it's not a perfect circle, still one solid blob
      const wobble = 1 + 0.12 * Math.sin(Math.atan2(dy, dx) * 5);
      if (dx * dx + dy * dy <= (r * wobble) * (r * wobble)) bmp[y * W + x] = 1;
    }
  }
  return bmp;
}

function lShapeBitmap(): Uint8Array {
  const bmp = new Uint8Array(W * H);
  const fillRect = (x0: number, y0: number, x1: number, y1: number): void => {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if (x >= 0 && x < W && y >= 0 && y < H) bmp[y * W + x] = 1;
      }
    }
  };
  fillRect(30, 20, 55, 100); // vertical bar
  fillRect(30, 78, 95, 100); // horizontal foot
  return bmp;
}

function starBitmap(): Uint8Array {
  const bmp = new Uint8Array(W * H);
  const cx = W / 2;
  const cy = H / 2;
  const spikes = 6;
  const outerR = 44;
  const innerR = 16;
  const poly: [number, number][] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const angle = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    poly.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  const inside = (px: number, py: number): boolean => {
    let count = 0;
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i]!;
      const [x2, y2] = poly[(i + 1) % poly.length]!;
      if (y1 === y2) continue;
      if (py < Math.min(y1, y2) || py >= Math.max(y1, y2)) continue;
      const xCross = x1 + ((py - y1) / (y2 - y1)) * (x2 - x1);
      if (xCross > px) count++;
    }
    return count % 2 === 1;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (inside(x, y)) bmp[y * W + x] = 1;
    }
  }
  return bmp;
}

// ---------------------------------------------------------------------------
// 1. Tracing pipeline over the 3 synthetic shapes
// ---------------------------------------------------------------------------

function testShape(name: string, bmp: Uint8Array, strokeCount: number): Fighter {
  console.log(`\n=== trace: ${name} ===`);
  const result = traceToVertices(bmp, W, H, strokeCount);

  assert(result.vertices.length >= 3, `>= 3 vertices (got ${result.vertices.length})`);
  assert(result.vertices.length <= 40, `<= 40 vertices (got ${result.vertices.length})`);
  assert(isSimplePolygon(result.vertices), "non-self-intersecting polygon");
  assert(
    result.mass >= MASS_MIN - 1e-6 && result.mass <= MASS_MAX + 1e-6,
    `mass in [${MASS_MIN}, ${MASS_MAX}] (got ${result.mass.toFixed(2)})`
  );
  assert(
    result.reach >= REACH_MIN - 1e-6 && result.reach <= REACH_MAX + 1e-6,
    `reach in [${REACH_MIN}, ${REACH_MAX}] (got ${result.reach.toFixed(2)})`
  );
  assert(
    result.stamina >= STAMINA_MIN - 1e-6 && result.stamina <= STAMINA_MAX + 1e-6,
    `stamina in [${STAMINA_MIN}, ${STAMINA_MAX}] (got ${result.stamina.toFixed(2)})`
  );
  assert(result.area > 0, `nonzero traced area fraction (got ${result.area.toFixed(4)})`);
  console.log(`  vertices=${result.vertices.length} mass=${result.mass.toFixed(2)} reach=${result.reach.toFixed(2)} stamina=${result.stamina.toFixed(2)} area=${result.area.toFixed(4)}`);

  return {
    drawingId: `test-${name}`,
    userId: "test-user",
    nickname: `test-${name}`,
    vertices: result.vertices,
    stats: { mass: result.mass, reach: result.reach, staminaCap: result.stamina, critChance: 0.05 },
    strokeCount,
    wins: 0,
    losses: 0,
    createdAt: Date.now(),
  };
}

const blobFighter = testShape("blob", blobBitmap(), 8);
const lShapeFighter = testShape("l-shape", lShapeBitmap(), 20);
const starFighter = testShape("star", starBitmap(), 35);

// ---------------------------------------------------------------------------
// 2. Full 2-fighter deterministic sim
// ---------------------------------------------------------------------------

console.log("\n=== fight sim: blob vs star (run twice for determinism) ===");
const matchId = "test-match-blob-vs-star";
const run1 = simulateFight(blobFighter, starFighter, matchId);
const run2 = simulateFight(blobFighter, starFighter, matchId);

assert(run1.result.winner === run2.result.winner, `deterministic winner (${run1.result.winner})`);
assert(run1.result.marginType === run2.result.marginType, `deterministic margin type (${run1.result.marginType})`);
assert(run1.result.durationMs === run2.result.durationMs, `deterministic duration (${run1.result.durationMs}ms)`);
assert(
  JSON.stringify(run1.frames) === JSON.stringify(run2.frames),
  "deterministic packed replay bytes"
);
assert(
  run1.result.winner === blobFighter.drawingId || run1.result.winner === starFighter.drawingId,
  "winner is one of the two combatants"
);

let unpacked;
try {
  unpacked = unpackFrames(run1.frames);
  assert(true, `unpackFrames roundtrip OK (${unpacked.length} frame ticks)`);
} catch (err) {
  assert(false, `unpackFrames roundtrip FAILED — ${(err as Error).message}`);
}

const size = packedSize(run1.frames);
assert(size <= MAX_FIGHT_REPLAY_BYTES, `packedSize ${size} <= budget ${MAX_FIGHT_REPLAY_BYTES}`);

console.log(`  result: winner=${run1.result.winner} margin=${run1.result.marginType} durationMs=${run1.result.durationMs} packedSize=${size}`);

// sanity: also confirm a third-party pairing (l-shape vs star) resolves without throwing
console.log("\n=== fight sim: l-shape vs star (smoke test) ===");
const run3 = simulateFight(lShapeFighter, starFighter, "test-match-lshape-vs-star");
assert(
  run3.result.winner === lShapeFighter.drawingId || run3.result.winner === starFighter.drawingId,
  "l-shape vs star resolves to a real combatant"
);

console.log(`\n${failures === 0 ? "ALL PASS" : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
