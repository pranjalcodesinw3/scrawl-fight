/**
 * SCRAWL BRAWL — shared sumo-push fight simulation core.
 *
 * Used by the server authority path (brawlSim / nightly bracket) and the
 * client live Phaser Matter spectacle. Deterministic given fighters + seed:
 * the only randomness is mulberry32(seed). No wall-clock dependence.
 *
 * Body-id convention: FIGHTER_A_ID (0) = fighterA, FIGHTER_B_ID (1) = fighterB.
 */
import Matter from "matter-js";
import * as decomp from "poly-decomp";
import type { Fighter, FightMarginType, FightReplay } from "./types";
import { packFrames, packedSize, type Frame, type FrameSample } from "./replayCodec";
import { hashString, mulberry32 } from "./rng";
import {
  APPROACH_FORCE_BASE,
  ATTACK_RANGE_MULTIPLIER,
  CRIT_IMPULSE,
  FIGHTER_A_ID,
  FIGHTER_B_ID,
  FIGHT_FIXED_DT_MS,
  FIGHT_REPLAY_TICK_MS,
  FOOTPRINT,
  MAX_FIGHT_MS,
  MAX_FIGHT_REPLAY_BYTES,
  PUSH_FORCE_BASE,
  RING_RADIUS,
  SPAWN_OFFSET,
  STAMINA_DRAIN_PER_TICK,
  STAMINA_REGEN_PER_TICK,
  STAMINA_TIRED_FLOOR,
} from "./constants";

// Wire poly-decomp once so Bodies.fromVertices can decompose concave outlines.
// Safe to call multiple times; Common.setDecomp just stores the module ref.
Matter.Common.setDecomp(decomp);

export const FIGHT_FRICTION_AIR = 0.015;
export const FIGHT_FRICTION = 0.5;
export const FIGHT_RESTITUTION = 0.15;

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function staminaFactor(stamina: number, cap: number): number {
  const frac = clamp(cap <= 0 ? 0 : stamina / cap, 0, 1);
  return STAMINA_TIRED_FLOOR + (1 - STAMINA_TIRED_FLOOR) * frac;
}

export function isValidBody(body: Matter.Body | undefined): body is Matter.Body {
  if (!body) return false;
  if (!Number.isFinite(body.position.x) || !Number.isFinite(body.position.y)) return false;
  if (!body.vertices || body.vertices.length < 3) return false;
  if (!Number.isFinite(body.area) || body.area <= 0) return false;
  return true;
}

/**
 * Traced vertices -> Matter.Bodies.fromVertices, with convex-hull then circle
 * fallbacks so a match never crashes (spec §4.4 / nightly cron safety).
 */
export function buildFighterBody(fighter: Fighter, x: number, y: number): Matter.Body {
  const opts: Matter.IBodyDefinition = {
    friction: FIGHT_FRICTION,
    frictionAir: FIGHT_FRICTION_AIR,
    restitution: FIGHT_RESTITUTION,
  };
  const vertexSet: Matter.Vector[] = fighter.vertices.map(([vx, vy]) => ({ x: vx, y: vy }));

  let body: Matter.Body | undefined;
  try {
    body = Matter.Bodies.fromVertices(x, y, [vertexSet], opts, true);
  } catch {
    body = undefined;
  }

  if (!isValidBody(body)) {
    try {
      // Vertices.hull only reads {x,y} at runtime; Vertex brand is construction-time.
      const hull = Matter.Vertices.hull(vertexSet as unknown as Matter.Vertex[]);
      body = Matter.Bodies.fromVertices(x, y, [hull], opts, true);
    } catch {
      body = undefined;
    }
  }

  if (!isValidBody(body)) {
    body = Matter.Bodies.circle(x, y, FOOTPRINT / 2, opts);
  }

  Matter.Body.setMass(body, Math.max(0.1, fighter.stats.mass));
  return body;
}

/** Mutable per-fighter combat state driven each fixed tick. */
export type FightStamina = { a: number; b: number };

export type FightTickInput = {
  bodyA: Matter.Body;
  bodyB: Matter.Body;
  fighterA: Fighter;
  fighterB: Fighter;
  stamina: FightStamina;
  rng: () => number;
  /** fixed physics dt in ms (usually FIGHT_FIXED_DT_MS) */
  dtMs: number;
};

/**
 * One sumo-push AI tick: approach/push forces, stamina drain/regen, crit kicks.
 * Mutates bodies + stamina. Caller is responsible for Engine.update.
 */
export function applyFightTick(input: FightTickInput): void {
  const { bodyA, bodyB, fighterA, fighterB, stamina, rng, dtMs } = input;
  const ticksPerSecond = 1000 / dtMs;

  const dx = bodyB.position.x - bodyA.position.x;
  const dy = bodyB.position.y - bodyA.position.y;
  const dist = Math.hypot(dx, dy) || 1;
  const dirAx = dx / dist;
  const dirAy = dy / dist;
  const dirBx = -dirAx;
  const dirBy = -dirAy;

  const attackRangeA = fighterA.stats.reach * ATTACK_RANGE_MULTIPLIER;
  const attackRangeB = fighterB.stats.reach * ATTACK_RANGE_MULTIPLIER;
  const inRangeA = dist <= attackRangeA;
  const inRangeB = dist <= attackRangeB;

  const forceA = (inRangeA ? PUSH_FORCE_BASE : APPROACH_FORCE_BASE) * staminaFactor(stamina.a, fighterA.stats.staminaCap);
  const forceB = (inRangeB ? PUSH_FORCE_BASE : APPROACH_FORCE_BASE) * staminaFactor(stamina.b, fighterB.stats.staminaCap);

  Matter.Body.applyForce(bodyA, bodyA.position, { x: dirAx * forceA, y: dirAy * forceA });
  Matter.Body.applyForce(bodyB, bodyB.position, { x: dirBx * forceB, y: dirBy * forceB });

  stamina.a = inRangeA
    ? Math.max(0, stamina.a - STAMINA_DRAIN_PER_TICK)
    : Math.min(fighterA.stats.staminaCap, stamina.a + STAMINA_REGEN_PER_TICK);
  stamina.b = inRangeB
    ? Math.max(0, stamina.b - STAMINA_DRAIN_PER_TICK)
    : Math.min(fighterB.stats.staminaCap, stamina.b + STAMINA_REGEN_PER_TICK);

  const perTickProbA = fighterA.stats.critChance / ticksPerSecond;
  if (rng() < perTickProbA) {
    Matter.Body.setVelocity(bodyA, {
      x: bodyA.velocity.x + dirAx * CRIT_IMPULSE,
      y: bodyA.velocity.y + dirAy * CRIT_IMPULSE,
    });
  }
  const perTickProbB = fighterB.stats.critChance / ticksPerSecond;
  if (rng() < perTickProbB) {
    Matter.Body.setVelocity(bodyB, {
      x: bodyB.velocity.x + dirBx * CRIT_IMPULSE,
      y: bodyB.velocity.y + dirBy * CRIT_IMPULSE,
    });
  }
}

/** Centroid ring-out check (spec §6). */
export function checkRingout(
  bodyA: Matter.Body,
  bodyB: Matter.Body,
  fighterA: Fighter,
  fighterB: Fighter
): { winner: string; loser: string; marginType: FightMarginType } | null {
  const distA = Math.hypot(bodyA.position.x, bodyA.position.y);
  const distB = Math.hypot(bodyB.position.x, bodyB.position.y);
  if (distA > RING_RADIUS) {
    return { winner: fighterB.drawingId, loser: fighterA.drawingId, marginType: "ringout" };
  }
  if (distB > RING_RADIUS) {
    return { winner: fighterA.drawingId, loser: fighterB.drawingId, marginType: "ringout" };
  }
  return null;
}

export function timeoutWinner(
  bodyA: Matter.Body,
  bodyB: Matter.Body,
  fighterA: Fighter,
  fighterB: Fighter
): { winner: string; loser: string; marginType: FightMarginType } {
  const distA = Math.hypot(bodyA.position.x, bodyA.position.y);
  const distB = Math.hypot(bodyB.position.x, bodyB.position.y);
  const winner = distA <= distB ? fighterA.drawingId : fighterB.drawingId;
  const loser = winner === fighterA.drawingId ? fighterB.drawingId : fighterA.drawingId;
  return { winner, loser, marginType: "timeout" };
}

// ---------------------------------------------------------------------------
// Frame recording helpers (server authority packing)
// ---------------------------------------------------------------------------

type RecordState = {
  lastRecordedTick: number;
  lastSample: Map<number, { x: number; y: number; angle: number }>;
};

function recordFrameIfDue(
  state: RecordState,
  frames: Frame[],
  absoluteMs: number,
  bodies: { id: number; body: Matter.Body }[]
): void {
  const tick = Math.floor(absoluteMs / FIGHT_REPLAY_TICK_MS);
  if (tick <= state.lastRecordedTick) return;

  const samples: FrameSample[] = [];
  for (const { id, body } of bodies) {
    const cur = { x: body.position.x, y: body.position.y, angle: body.angle };
    const prev = state.lastSample.get(id);
    if (!prev || Math.hypot(cur.x - prev.x, cur.y - prev.y) >= 0.1 || Math.abs(cur.angle - prev.angle) >= 0.01) {
      samples.push({ bodyId: id, ...cur });
      state.lastSample.set(id, cur);
    }
  }
  if (samples.length === 0) return;
  frames.push({ t: tick * FIGHT_REPLAY_TICK_MS, samples });
  state.lastRecordedTick = tick;
}

function downsample(frames: Frame[]): Frame[] {
  const out: Frame[] = [];
  for (let i = 0; i < frames.length; i += 2) {
    const f = frames[i];
    if (f) out.push(f);
  }
  return out;
}

/**
 * Headless authority sim. Pure given (fighterA, fighterB, matchId).
 * Seed = hashString(matchId). Client live mode may re-run with the same seed
 * for spectacle; packed frames remain the server source of truth for lerp fallback.
 */
export function simulateFight(fighterA: Fighter, fighterB: Fighter, matchId: string): FightReplay {
  const seed = hashString(matchId);
  const rng = mulberry32(seed);

  const engine = Matter.Engine.create({ gravity: { x: 0, y: 0 } });
  engine.enableSleeping = false;
  const world = engine.world;

  const bodyA = buildFighterBody(fighterA, -SPAWN_OFFSET, 0);
  const bodyB = buildFighterBody(fighterB, SPAWN_OFFSET, 0);
  Matter.Composite.add(world, [bodyA, bodyB]);

  const stamina: FightStamina = {
    a: fighterA.stats.staminaCap,
    b: fighterB.stats.staminaCap,
  };

  const frames: Frame[] = [];
  const recordState: RecordState = { lastRecordedTick: -1, lastSample: new Map() };
  const trackedBodies = [
    { id: FIGHTER_A_ID, body: bodyA },
    { id: FIGHTER_B_ID, body: bodyB },
  ];

  let elapsedMs = 0;
  let outcome: { winner: string; loser: string; marginType: FightMarginType } | null = null;

  for (let stepMs = 0; stepMs < MAX_FIGHT_MS; stepMs += FIGHT_FIXED_DT_MS) {
    applyFightTick({
      bodyA,
      bodyB,
      fighterA,
      fighterB,
      stamina,
      rng,
      dtMs: FIGHT_FIXED_DT_MS,
    });

    Matter.Engine.update(engine, FIGHT_FIXED_DT_MS);
    elapsedMs = stepMs + FIGHT_FIXED_DT_MS;

    recordFrameIfDue(recordState, frames, elapsedMs, trackedBodies);

    outcome = checkRingout(bodyA, bodyB, fighterA, fighterB);
    if (outcome) break;
  }

  if (!outcome) {
    outcome = timeoutWinner(bodyA, bodyB, fighterA, fighterB);
  }

  let outFrames = frames;
  let packed = packFrames(outFrames);
  let guard = 0;
  while (packedSize(packed) > MAX_FIGHT_REPLAY_BYTES && outFrames.length > 4 && guard < 12) {
    outFrames = downsample(outFrames);
    packed = packFrames(outFrames);
    guard++;
  }

  return {
    v: 1,
    matchId,
    fighterA: fighterA.drawingId,
    fighterB: fighterB.drawingId,
    seed,
    frames: packed,
    result: {
      winner: outcome.winner,
      loser: outcome.loser,
      marginType: outcome.marginType,
      durationMs: elapsedMs,
    },
  };
}

/** Seed used for a match — same as authority sim (hash of matchId). */
export function fightSeedFromMatchId(matchId: string): number {
  return hashString(matchId);
}
