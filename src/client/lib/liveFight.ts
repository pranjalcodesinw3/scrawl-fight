/**
 * SCRAWL BRAWL — live Phaser Matter fight re-sim (spectacle mode).
 *
 * When a FightReplay has seed + both fighters carry vertices, re-run the
 * sumo-push loop client-side with Phaser's Matter world (same force / stamina /
 * crit logic as shared/fightSim). Ink polygons track body pose; collisions fire
 * particles + camera shake. Server result remains authority for the winner label.
 *
 * Falls back to FightReplayPlayer (pure lerp) when init fails or data is thin.
 */
import * as Phaser from "phaser";
import Matter from "matter-js";
import type { Fighter, FightReplay } from "../../shared/types";
import {
  FIGHT_FIXED_DT_MS,
  FOOTPRINT,
  MAX_FIGHT_MS,
  RING_RADIUS,
  SPAWN_OFFSET,
} from "../../shared/constants";
import {
  applyFightTick,
  buildFighterBody,
  checkRingout,
  FIGHT_FRICTION,
  FIGHT_FRICTION_AIR,
  type FightStamina,
} from "../../shared/fightSim";
import { mulberry32 } from "../../shared/rng";
import { COLORS } from "./palette";
import { inkSplashBurst } from "./fighterInk";
import { impactThwack } from "./inkSfx";
import { FightReplayPlayer, type RingView } from "./replayPlayer";

/** Prefer replay.seed; fall back to hash already embedded by server (always present). */
function resolveSeed(replay: FightReplay): number {
  return replay.seed >>> 0;
}

function canLiveSim(fighterA: Fighter, fighterB: Fighter, replay: FightReplay): boolean {
  if (!Number.isFinite(replay.seed)) return false;
  if (!fighterA.vertices || fighterA.vertices.length < 3) return false;
  if (!fighterB.vertices || fighterB.vertices.length < 3) return false;
  return true;
}

/**
 * Shared player surface used by the Replay scene: either live Matter or lerp.
 */
export type FightPlayer = {
  update(dtMs: number): boolean;
  readonly winner: string;
  destroy(): void;
};

/**
 * Build the best available fight player. Prefers live Phaser Matter re-sim;
 * on any failure returns pure keyframe lerp (FightReplayPlayer).
 */
export function createFightPlayer(
  scene: Phaser.Scene,
  replay: FightReplay,
  fighterA: Fighter,
  fighterB: Fighter,
  view: RingView
): FightPlayer {
  if (canLiveSim(fighterA, fighterB, replay)) {
    try {
      return new LiveMatterFight(scene, replay, fighterA, fighterB, view);
    } catch (err) {
      console.error("[liveFight] Matter live init failed, falling back to lerp:", err);
    }
  }
  return new FightReplayPlayer(scene, replay, fighterA, fighterB, view);
}

/**
 * Live Matter re-sim. Physics run in world units (same as server); display
 * transforms through RingView. Phaser auto-step is disabled — we fixed-step
 * with the same FIGHT_FIXED_DT_MS as the authority sim for stable spectacle.
 */
export class LiveMatterFight implements FightPlayer {
  private readonly seed: number;
  private readonly rng: () => number;
  private readonly bodyA: Matter.Body;
  private readonly bodyB: Matter.Body;
  private readonly polyA: Phaser.GameObjects.Polygon;
  private readonly polyB: Phaser.GameObjects.Polygon;
  private readonly ringGfx: Phaser.GameObjects.Graphics;
  private readonly flash: Phaser.GameObjects.Rectangle;
  private readonly stamina: FightStamina;
  private readonly engine: Matter.Engine;
  private readonly world: Matter.World;

  private accumulator = 0;
  private elapsedMs = 0;
  private done = false;
  /** Post-finish freeze: zoom winner + confetti before caller shows poster. */
  private freezing = false;
  private freezeElapsed = 0;
  private freezeStarted = false;
  private readonly freezeHoldMs = 600;
  private lastImpactAt = -9999;
  private readonly impactCooldownMs = 220;
  private collisionHandler: ((event: Matter.IEventCollision<Matter.Engine>) => void) | null = null;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly replay: FightReplay,
    private readonly fighterA: Fighter,
    private readonly fighterB: Fighter,
    private readonly view: RingView
  ) {
    this.seed = resolveSeed(replay);
    this.rng = mulberry32(this.seed);

    // decomp is wired by shared/fightSim module load (Bodies.fromVertices path).
    this.engine = Matter.Engine.create({ gravity: { x: 0, y: 0 } });
    this.engine.enableSleeping = false;
    this.world = this.engine.world;

    this.bodyA = buildFighterBody(fighterA, -SPAWN_OFFSET, 0);
    this.bodyB = buildFighterBody(fighterB, SPAWN_OFFSET, 0);
    // Tag for collision juice filtering.
    (this.bodyA as Matter.Body & { label: string }).label = "fighterA";
    (this.bodyB as Matter.Body & { label: string }).label = "fighterB";
    Matter.Composite.add(this.world, [this.bodyA, this.bodyB]);

    // Soft ring walls: static circle segments so edge contact has weight.
    // Sensors only — ringout still uses centroid distance (matches server).
    this.addRingBoundary();

    this.stamina = {
      a: fighterA.stats.staminaCap,
      b: fighterB.stats.staminaCap,
    };

    this.ringGfx = scene.add.graphics();
    this.drawRing();

    this.polyA = this.buildFighterPoly(fighterA, COLORS.ink);
    this.polyB = this.buildFighterPoly(fighterB, COLORS.blood);

    this.flash = scene.add
      .rectangle(scene.scale.width / 2, scene.scale.height / 2, scene.scale.width, scene.scale.height, COLORS.blood, 0)
      .setDepth(50)
      .setAlpha(0);

    this.collisionHandler = (event) => {
      for (const pair of event.pairs) {
        const labels = [pair.bodyA.label, pair.bodyB.label];
        if (labels.includes("fighterA") && labels.includes("fighterB")) {
          const mx = (pair.bodyA.position.x + pair.bodyB.position.x) / 2;
          const my = (pair.bodyA.position.y + pair.bodyB.position.y) / 2;
          const rel = Math.hypot(
            pair.bodyA.velocity.x - pair.bodyB.velocity.x,
            pair.bodyA.velocity.y - pair.bodyB.velocity.y
          );
          this.fireImpact(mx, my, rel);
        } else if (labels.includes("ringWall")) {
          // Edge clip: softer chalk dust at the ring line.
          const fighter = pair.bodyA.label === "ringWall" ? pair.bodyB : pair.bodyA;
          this.fireImpact(fighter.position.x, fighter.position.y, 4);
        }
      }
    };
    Matter.Events.on(this.engine, "collisionStart", this.collisionHandler);

    // Pause Phaser's own Matter world auto-update if present — we own the engine.
    if (scene.matter?.world) {
      try {
        scene.matter.world.autoUpdate = false;
      } catch {
        /* optional */
      }
    }

    this.syncPolys();
  }

  private addRingBoundary(): void {
    // Sensor ring at RING_RADIUS: does not block (ringout is centroid-based
    // like the server) but collisionStart against ringWall fires edge juice.
    const segments = 28;
    const r = RING_RADIUS;
    const walls: Matter.Body[] = [];
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const mid = (a0 + a1) / 2;
      const chord = 2 * r * Math.sin((a1 - a0) / 2);
      const wall = Matter.Bodies.rectangle(Math.cos(mid) * r, Math.sin(mid) * r, chord + 2, 8, {
        isStatic: true,
        isSensor: true,
        label: "ringWall",
        angle: mid + Math.PI / 2,
      });
      walls.push(wall);
    }
    Matter.Composite.add(this.world, walls);
  }

  private drawRing(): void {
    this.ringGfx.lineStyle(4, COLORS.chalk, 0.9);
    this.ringGfx.strokeCircle(this.view.centerX, this.view.centerY, RING_RADIUS * this.view.scale);
    this.ringGfx.lineStyle(1.5, COLORS.inkSoft, 0.35);
    this.ringGfx.strokeCircle(this.view.centerX, this.view.centerY, (RING_RADIUS + 8) * this.view.scale);
  }

  private buildFighterPoly(fighter: Fighter, color: number): Phaser.GameObjects.Polygon {
    const pts = fighter.vertices.flatMap(([x, y]) => [x * this.view.scale, y * this.view.scale]);
    const poly = this.scene.add.polygon(this.view.centerX, this.view.centerY, pts, color, 0.92);
    poly.setStrokeStyle(2, COLORS.ink, 1);
    poly.setOrigin(0.5, 0.5);
    return poly;
  }

  private worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return {
      x: this.view.centerX + wx * this.view.scale,
      y: this.view.centerY + wy * this.view.scale,
    };
  }

  private syncPolys(): void {
    const a = this.worldToScreen(this.bodyA.position.x, this.bodyA.position.y);
    const b = this.worldToScreen(this.bodyB.position.x, this.bodyB.position.y);
    this.polyA.setPosition(a.x, a.y).setRotation(this.bodyA.angle);
    this.polyB.setPosition(b.x, b.y).setRotation(this.bodyB.angle);
  }

  private fireImpact(worldX: number, worldY: number, relSpeed: number): void {
    if (this.elapsedMs - this.lastImpactAt < this.impactCooldownMs) return;
    this.lastImpactAt = this.elapsedMs;

    const { x: sx, y: sy } = this.worldToScreen(worldX, worldY);
    const intensity = Math.min(1, relSpeed / 12);

    impactThwack(intensity);
    this.scene.cameras.main.shake(90 + intensity * 70, 0.004 + intensity * 0.01);

    this.flash.setAlpha(0.16 + intensity * 0.24);
    this.scene.tweens.add({
      targets: this.flash,
      alpha: 0,
      duration: 110 + intensity * 90,
      ease: "Cubic.easeOut",
    });

    inkSplashBurst(this.scene, sx, sy, 7 + Math.floor(intensity * 8), COLORS.ink);
    if (intensity > 0.45) {
      inkSplashBurst(this.scene, sx, sy, 4, COLORS.blood);
    }
  }

  /** advance simulation; returns true once finished + freeze-frame complete */
  update(dtMs: number): boolean {
    if (this.done && this.freezing) {
      this.freezeElapsed += dtMs;
      this.syncPolys();
      if (this.freezeElapsed >= this.freezeHoldMs) {
        this.freezing = false;
        // Ease camera back so poster UI is readable and centered.
        const cam = this.scene.cameras.main;
        cam.pan(cam.centerX, cam.centerY, 220, "Cubic.easeOut");
        this.scene.tweens.add({
          targets: cam,
          zoom: 1,
          duration: 220,
          ease: "Cubic.easeOut",
        });
        return true;
      }
      return false;
    }
    if (this.done) return true;

    this.accumulator += Math.min(dtMs, 50);
    const step = FIGHT_FIXED_DT_MS;

    while (this.accumulator >= step && !this.done) {
      this.accumulator -= step;

      applyFightTick({
        bodyA: this.bodyA,
        bodyB: this.bodyB,
        fighterA: this.fighterA,
        fighterB: this.fighterB,
        stamina: this.stamina,
        rng: this.rng,
        dtMs: step,
      });

      Matter.Engine.update(this.engine, step);
      this.elapsedMs += step;

      const ringout = checkRingout(this.bodyA, this.bodyB, this.fighterA, this.fighterB);
      if (ringout || this.elapsedMs >= MAX_FIGHT_MS) {
        this.done = true;
        break;
      }
    }

    this.syncPolys();

    if (this.done && !this.freezeStarted) {
      this.freezeStarted = true;
      this.freezing = true;
      this.freezeElapsed = 0;
      this.beginFinishFreeze();
      return false;
    }
    if (this.done) return true;
    return false;
  }

  /** 0.6s freeze: zoom on winner poly + confetti ink bursts. */
  private beginFinishFreeze(): void {
    const winnerIsA = this.replay.result.winner === this.fighterA.drawingId;
    const winPoly = winnerIsA ? this.polyA : this.polyB;
    const losePoly = winnerIsA ? this.polyB : this.polyA;
    const wx = winPoly.x;
    const wy = winPoly.y;

    // Soft dim on loser.
    this.scene.tweens.add({
      targets: losePoly,
      alpha: 0.35,
      duration: 200,
      ease: "Cubic.easeOut",
    });
    // Winner pulse.
    this.scene.tweens.add({
      targets: winPoly,
      scaleX: 1.12,
      scaleY: 1.12,
      duration: 280,
      yoyo: true,
      repeat: 1,
      ease: "Sine.easeInOut",
    });

    // Camera zoom toward winner (screen space).
    const cam = this.scene.cameras.main;
    cam.pan(wx, wy, 280, "Cubic.easeOut");
    this.scene.tweens.add({
      targets: cam,
      zoom: 1.35,
      duration: 320,
      ease: "Cubic.easeOut",
    });

    // Confetti ink bursts around winner.
    inkSplashBurst(this.scene, wx, wy, 18, COLORS.ink);
    inkSplashBurst(this.scene, wx, wy, 12, COLORS.blood);
    inkSplashBurst(this.scene, wx, wy, 8, COLORS.gold);
    this.scene.time.delayedCall(180, () => {
      if (!winPoly.active) return;
      inkSplashBurst(this.scene, winPoly.x, winPoly.y, 10, COLORS.blood);
    });
    this.scene.time.delayedCall(360, () => {
      if (!winPoly.active) return;
      inkSplashBurst(this.scene, winPoly.x, winPoly.y, 8, COLORS.gold);
    });

    impactThwack(0.9);
    cam.shake(160, 0.008);
  }

  get winner(): string {
    return this.replay.result.winner;
  }

  destroy(): void {
    if (this.collisionHandler) {
      Matter.Events.off(this.engine, "collisionStart", this.collisionHandler);
      this.collisionHandler = null;
    }
    Matter.World.clear(this.world, false);
    Matter.Engine.clear(this.engine);
    this.ringGfx.destroy();
    this.polyA.destroy();
    this.polyB.destroy();
    this.flash.destroy();
  }
}

// ---------------------------------------------------------------------------
// Optional post-submit mini spar (Draw celebration) — one fighter bouncing
// in a tiny Phaser Matter ring for ~2s.
// ---------------------------------------------------------------------------

export type MiniSparHandle = {
  destroy(): void;
};

/**
 * 2s Phaser Matter spar demo: fighter body bounces in a mini ring.
 * Uses scene.matter when available; no-ops safely if Matter is missing.
 */
export function playMiniSpar(
  scene: Phaser.Scene,
  fighter: Fighter,
  cx: number,
  cy: number,
  radiusPx = 70
): MiniSparHandle | null {
  if (!scene.matter?.world) {
    console.error("[liveFight] playMiniSpar: Matter not enabled on scene");
    return null;
  }
  if (!fighter.vertices || fighter.vertices.length < 3) return null;

  const scale = (radiusPx * 0.55) / (FOOTPRINT / 2);

  // Local mini engine so we don't pollute the global world with long-lived bodies.
  const engine = Matter.Engine.create({ gravity: { x: 0, y: 0 } });
  engine.enableSleeping = false;

  const vertexSet = fighter.vertices.map(([vx, vy]) => ({ x: vx * scale, y: vy * scale }));
  let body: Matter.Body | undefined;
  try {
    body = Matter.Bodies.fromVertices(0, 0, [vertexSet], {
      friction: FIGHT_FRICTION,
      frictionAir: 0.02,
      restitution: 0.55,
    }, true);
  } catch {
    body = undefined;
  }
  if (!body || !body.vertices || body.vertices.length < 3) {
    body = Matter.Bodies.circle(0, 0, (FOOTPRINT / 2) * scale, {
      friction: FIGHT_FRICTION,
      frictionAir: 0.02,
      restitution: 0.55,
    });
  }
  Matter.Body.setMass(body, Math.max(0.1, fighter.stats.mass));
  Matter.Body.setVelocity(body, { x: 2.8, y: -1.6 });
  Matter.Body.setAngularVelocity(body, 0.08);

  const segments = 16;
  const walls: Matter.Body[] = [];
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    const chord = 2 * radiusPx * Math.sin((a1 - a0) / 2);
    walls.push(
      Matter.Bodies.rectangle(Math.cos(mid) * radiusPx, Math.sin(mid) * radiusPx, chord + 2, 8, {
        isStatic: true,
        restitution: 0.7,
        friction: FIGHT_FRICTION_AIR,
        label: "miniRing",
        angle: mid + Math.PI / 2,
      })
    );
  }
  Matter.Composite.add(engine.world, [body, ...walls]);

  const pts = fighter.vertices.flatMap(([x, y]) => [x * scale, y * scale]);
  const poly = scene.add.polygon(cx, cy, pts, COLORS.ink, 0.95);
  poly.setStrokeStyle(2.5, COLORS.blood, 1);
  poly.setOrigin(0.5, 0.5);
  poly.setDepth(20);

  const ring = scene.add.graphics().setDepth(19);
  ring.lineStyle(2.5, COLORS.chalk, 0.85);
  ring.strokeCircle(cx, cy, radiusPx);

  let alive = true;
  let acc = 0;
  let life = 0;
  const MAX_MS = 2000;
  const STEP = 1000 / 60;

  const onUpdate = (_t: number, dt: number): void => {
    if (!alive) return;
    life += dt;
    acc += Math.min(dt, 40);
    while (acc >= STEP) {
      acc -= STEP;
      // Gentle center pull so it keeps sparring inside the ring.
      const pull = 0.00035;
      Matter.Body.applyForce(body!, body!.position, {
        x: -body!.position.x * pull,
        y: -body!.position.y * pull,
      });
      Matter.Engine.update(engine, STEP);
    }
    poly.setPosition(cx + body!.position.x, cy + body!.position.y);
    poly.setRotation(body!.angle);

    if (life >= MAX_MS) {
      cleanup();
    }
  };

  const cleanup = (): void => {
    if (!alive) return;
    alive = false;
    scene.events.off("update", onUpdate);
    Matter.World.clear(engine.world, false);
    Matter.Engine.clear(engine);
    poly.destroy();
    ring.destroy();
  };

  scene.events.on("update", onUpdate);
  // Auto-clean if scene shuts down early.
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, cleanup);

  return { destroy: cleanup };
}
