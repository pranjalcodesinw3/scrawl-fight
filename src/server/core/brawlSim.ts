/**
 * SCRAWL BRAWL — headless sumo-push fight sim (spec §6). Deterministic
 * server-side Matter.js, the same architectural pattern as SIEGE's
 * core/ghostSiege.ts: a real physics engine runs once, headless, at
 * bracket-resolution time; clients only ever play back the recorded
 * keyframes (shared/replayCodec.ts), never execute physics themselves.
 *
 * Body-id convention for recorded frames: FIGHTER_A_ID (0) = fighterA,
 * FIGHTER_B_ID (1) = fighterB. Fixed for the lifetime of one match.
 *
 * Determinism: the ONLY source of randomness is a PRNG seeded from a hash
 * of matchId (shared/rng.ts) — no Math.random(), no Date.now(), no
 * wall-clock dependence anywhere in the tick loop. Same two fighters + same
 * matchId always produces the same replay.
 */
import Matter from "matter-js";
import * as decomp from "poly-decomp";
import type { Fighter, FightMarginType, FightReplay } from "../../shared/types";
import { packFrames, packedSize, type Frame, type FrameSample } from "../../shared/replayCodec";
import { hashString, mulberry32 } from "../../shared/rng";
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
} from "../../shared/constants";

// Wire poly-decomp once at module load so Matter.Bodies.fromVertices below
// can actually run its flagInternal concave-decomposition path (spec §4.4)
// on non-convex fighter outlines. Without this, matter-js silently falls
// back to the convex hull of every concave drawing (a valid body, per
// matter-js's own fallback, but it quietly erases limbs/concavities the
// spec explicitly asks the decomposition step to preserve).
Matter.Common.setDecomp(decomp);

const FIGHT_FRICTION_AIR = 0.015;
const FIGHT_FRICTION = 0.5;
const FIGHT_RESTITUTION = 0.15;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// ---------------------------------------------------------------------------
// Body construction — traced vertices -> Matter.Bodies.fromVertices, with the
// convex-hull fallback the spec requires when concave decomposition fails,
// and an ultimate circle fallback so a match NEVER crashes the nightly cron.
// ---------------------------------------------------------------------------

function isValidBody(body: Matter.Body | undefined): body is Matter.Body {
  if (!body) return false;
  if (!Number.isFinite(body.position.x) || !Number.isFinite(body.position.y)) return false;
  if (!body.vertices || body.vertices.length < 3) return false;
  if (!Number.isFinite(body.area) || body.area <= 0) return false;
  return true;
}

function buildFighterBody(fighter: Fighter, x: number, y: number): Matter.Body {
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
      // Vertices.hull only reads {x,y} at runtime; @types/matter-js's Vertex
      // brand (index/body/isInternal) is a construction-time decoration we
      // don't have yet, hence the cast.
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

// ---------------------------------------------------------------------------
// Frame recording (20Hz, mirrors ghostSiege's awake-only dedupe)
// ---------------------------------------------------------------------------

interface RecordState {
  lastRecordedTick: number;
  lastSample: Map<number, { x: number; y: number; angle: number }>;
}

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

// ---------------------------------------------------------------------------
// Main sim
// ---------------------------------------------------------------------------

function staminaFactor(stamina: number, cap: number): number {
  const frac = clamp(cap <= 0 ? 0 : stamina / cap, 0, 1);
  return STAMINA_TIRED_FLOOR + (1 - STAMINA_TIRED_FLOOR) * frac;
}

/**
 * Runs one deterministic headless sumo-push match. Pure given (fighterA,
 * fighterB, matchId): no wall-clock or ambient RNG dependence.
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

  let staminaA = fighterA.stats.staminaCap;
  let staminaB = fighterB.stats.staminaCap;

  const frames: Frame[] = [];
  const recordState: RecordState = { lastRecordedTick: -1, lastSample: new Map() };
  const trackedBodies = [
    { id: FIGHTER_A_ID, body: bodyA },
    { id: FIGHTER_B_ID, body: bodyB },
  ];

  const ticksPerSecond = 1000 / FIGHT_FIXED_DT_MS;
  let elapsedMs = 0;
  let winner: string | undefined;
  let marginType: FightMarginType = "timeout";

  for (let stepMs = 0; stepMs < MAX_FIGHT_MS; stepMs += FIGHT_FIXED_DT_MS) {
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

    const forceA = (inRangeA ? PUSH_FORCE_BASE : APPROACH_FORCE_BASE) * staminaFactor(staminaA, fighterA.stats.staminaCap);
    const forceB = (inRangeB ? PUSH_FORCE_BASE : APPROACH_FORCE_BASE) * staminaFactor(staminaB, fighterB.stats.staminaCap);

    Matter.Body.applyForce(bodyA, bodyA.position, { x: dirAx * forceA, y: dirAy * forceA });
    Matter.Body.applyForce(bodyB, bodyB.position, { x: dirBx * forceB, y: dirBy * forceB });

    staminaA = inRangeA
      ? Math.max(0, staminaA - STAMINA_DRAIN_PER_TICK)
      : Math.min(fighterA.stats.staminaCap, staminaA + STAMINA_REGEN_PER_TICK);
    staminaB = inRangeB
      ? Math.max(0, staminaB - STAMINA_DRAIN_PER_TICK)
      : Math.min(fighterB.stats.staminaCap, staminaB + STAMINA_REGEN_PER_TICK);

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

    Matter.Engine.update(engine, FIGHT_FIXED_DT_MS);
    elapsedMs = stepMs + FIGHT_FIXED_DT_MS;

    recordFrameIfDue(recordState, frames, elapsedMs, trackedBodies);

    const distA = Math.hypot(bodyA.position.x, bodyA.position.y);
    const distB = Math.hypot(bodyB.position.x, bodyB.position.y);
    if (distA > RING_RADIUS) {
      winner = fighterB.drawingId;
      marginType = "ringout";
      break;
    }
    if (distB > RING_RADIUS) {
      winner = fighterA.drawingId;
      marginType = "ringout";
      break;
    }
  }

  if (!winner) {
    const distA = Math.hypot(bodyA.position.x, bodyA.position.y);
    const distB = Math.hypot(bodyB.position.x, bodyB.position.y);
    winner = distA <= distB ? fighterA.drawingId : fighterB.drawingId;
    marginType = "timeout";
  }
  const loser = winner === fighterA.drawingId ? fighterB.drawingId : fighterA.drawingId;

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
    result: { winner, loser, marginType, durationMs: elapsedMs },
  };
}
