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
  timeoutWinner,
  type FightStamina,
} from "../../shared/fightSim";
import { mulberry32 } from "../../shared/rng";
import { COLORS } from "./palette";
import { confettiBurst, inkSplashBurst } from "./fighterInk";
import { impactThwack, stampThud } from "./inkSfx";
import { inkText } from "./inkFont";
import { FightReplayPlayer, type RingView } from "./replayPlayer";
import { fightStars, fightPoints, starGlyphs, markMission } from "../../shared/rewards";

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
  /** Live-sim winner (ringout / timeout); falls back to replay.result for authority. */
  private liveWinnerId: string | undefined;
  /** Post-finish freeze: 400ms slow-mo then WINNER stamp before caller shows poster. */
  private freezing = false;
  private freezeElapsed = 0;
  private freezeStarted = false;
  private winnerStamped = false;
  private readonly slowMoMs = 400;
  private readonly freezeHoldMs = 950;
  private lastImpactAt = -9999;
  private readonly impactCooldownMs = 220;
  private collisionHandler: ((event: Matter.IEventCollision<Matter.Engine>) => void) | null = null;
  private winnerStamp: Phaser.GameObjects.Container | undefined;
  private clashLabel: Phaser.GameObjects.Container | undefined;
  private camFollowX: number;
  private camFollowY: number;
  /** C.A.T.S.-style first contact: fire once per live fight. */
  private firstContactDone = false;
  /** Wall-clock end of 120ms hitstop (performance.now()). 0 = inactive. */
  private hitstopUntil = 0;
  private hitstopRestoreScale = 1;
  /** Heavy shake deferred until time.scale restores so duration isn't stretched. */
  private pendingFirstContactShake = false;
  /** Wall-clock fade for CLASH! (not tied to hitstop restore). */
  private clashFadeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Arena floor dust spawn accumulator (ms). */
  private dustAcc = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly replay: FightReplay,
    private readonly fighterA: Fighter,
    private readonly fighterB: Fighter,
    private readonly view: RingView
  ) {
    this.seed = resolveSeed(replay);
    this.rng = mulberry32(this.seed);
    this.camFollowX = view.centerX;
    this.camFollowY = view.centerY;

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
          // First fighter-fighter collision: C.A.T.S.-style crash beat.
          if (!this.firstContactDone) {
            this.fireFirstContact(mx, my, rel);
          } else {
            this.fireImpact(mx, my, rel);
          }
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
    // Hard collisions bypass cooldown so big hits always land juice.
    const hard = relSpeed >= 9;
    if (!hard && this.elapsedMs - this.lastImpactAt < this.impactCooldownMs) return;
    if (hard && this.elapsedMs - this.lastImpactAt < 90) return;
    this.lastImpactAt = this.elapsedMs;

    const { x: sx, y: sy } = this.worldToScreen(worldX, worldY);
    const intensity = Math.min(1, relSpeed / 12);

    impactThwack(intensity);
    const shakeDur = hard ? 140 + intensity * 90 : 90 + intensity * 70;
    const shakeMag = hard ? 0.01 + intensity * 0.016 : 0.004 + intensity * 0.01;
    this.scene.cameras.main.shake(shakeDur, shakeMag);

    this.flash.setAlpha(0.16 + intensity * 0.24 + (hard ? 0.08 : 0));
    this.scene.tweens.add({
      targets: this.flash,
      alpha: 0,
      duration: 110 + intensity * 90,
      ease: "Cubic.easeOut",
    });

    inkSplashBurst(this.scene, sx, sy, 7 + Math.floor(intensity * 8), COLORS.ink);
    if (intensity > 0.45 || hard) {
      inkSplashBurst(this.scene, sx, sy, hard ? 7 : 4, COLORS.blood);
    }
  }

  /**
   * First fighter-fighter contact of a live fight: heavy shake, ink explosion,
   * 120ms hitstop (time.scale), floating "CLASH!", impactThwack.
   * Spectacle only — does not alter fightSim authority / seed outcome.
   */
  private fireFirstContact(worldX: number, worldY: number, _relSpeed: number): void {
    this.firstContactDone = true;
    this.lastImpactAt = this.elapsedMs;

    const { x: sx, y: sy } = this.worldToScreen(worldX, worldY);

    impactThwack(1);

    // Hold a hard flash through hitstop; fade after time.scale restores.
    this.flash.setAlpha(0.55);

    // Ink explosion particles (double burst + blood flecks). Particles are
    // already spawned; their tweens stretch during hitstop then finish after.
    inkSplashBurst(this.scene, sx, sy, 32, COLORS.ink);
    inkSplashBurst(this.scene, sx, sy, 20, COLORS.blood);
    inkSplashBurst(this.scene, sx, sy, 10, COLORS.chalk);

    // Floating "CLASH!" stamp (full opacity immediately so the freeze reads it).
    if (this.clashFadeTimer !== null) {
      clearTimeout(this.clashFadeTimer);
      this.clashFadeTimer = null;
    }
    this.clashLabel?.destroy(true);
    const label = inkText(this.scene, sx, sy - 36, "CLASH!", {
      size: 11,
      color: COLORS.blood,
      align: "center",
    });
    label.setDepth(70).setScale(1.25).setAlpha(1).setAngle(-6);
    this.clashLabel = label;
    // Wall-clock fade so time.scale hitstop cannot stall the text.
    this.clashFadeTimer = setTimeout(() => {
      this.clashFadeTimer = null;
      if (!label.active) return;
      // Restore scale first so the fade tween runs at normal speed.
      if (this.hitstopUntil > 0) {
        this.scene.time.timeScale = this.hitstopRestoreScale > 0 ? this.hitstopRestoreScale : 1;
        this.hitstopUntil = 0;
      }
      this.scene.tweens.add({
        targets: label,
        alpha: 0,
        y: sy - 88,
        scale: 1.45,
        duration: 320,
        ease: "Cubic.easeOut",
        onComplete: () => {
          label.destroy();
          if (this.clashLabel === label) this.clashLabel = undefined;
        },
      });
    }, 140);

    // 120ms hitstop: drop time.scale near-zero; restore on wall clock so we
    // never stick frozen if scene.time events are also scaled. Heavy shake
    // is deferred until restore so its duration is not stretched by scale.
    this.hitstopRestoreScale = this.scene.time.timeScale > 0 ? this.scene.time.timeScale : 1;
    this.scene.time.timeScale = 0.02;
    this.hitstopUntil = performance.now() + 120;
    this.pendingFirstContactShake = true;
  }

  /** Soft chalk dust along the ring floor while the fight runs. */
  private spawnArenaDust(): void {
    if (this.done || this.freezing) return;
    const rScreen = RING_RADIUS * this.view.scale;
    // Lower band of the ring ("floor") with slight horizontal spread.
    const floorY = this.view.centerY + rScreen * 0.52;
    const spread = rScreen * 0.72;
    const n = 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) {
      const x = this.view.centerX + (Math.random() - 0.5) * spread;
      const y = floorY + (Math.random() - 0.5) * 14;
      const r = 1.2 + Math.random() * 2.4;
      const dust = this.scene.add
        .circle(x, y, r, COLORS.chalk, 0.12 + Math.random() * 0.14)
        .setDepth(6);
      this.scene.tweens.add({
        targets: dust,
        x: x + (Math.random() - 0.5) * 22,
        y: y - 6 - Math.random() * 18,
        alpha: 0,
        scale: 0.25 + Math.random() * 0.35,
        duration: 520 + Math.random() * 480,
        ease: "Cubic.easeOut",
        onComplete: () => dust.destroy(),
      });
    }
  }

  /** End hitstop early (finish / destroy). Does not cancel CLASH fade. */
  private clearHitstop(): void {
    if (this.hitstopUntil > 0 || this.scene.time.timeScale !== this.hitstopRestoreScale) {
      this.scene.time.timeScale = this.hitstopRestoreScale > 0 ? this.hitstopRestoreScale : 1;
    }
    this.hitstopUntil = 0;
    if (this.pendingFirstContactShake) {
      this.pendingFirstContactShake = false;
      this.scene.cameras.main.shake(300, 0.032);
      this.scene.tweens.add({
        targets: this.flash,
        alpha: 0,
        duration: 180,
        ease: "Cubic.easeOut",
      });
    }
  }

  private clearClashFx(): void {
    if (this.clashFadeTimer !== null) {
      clearTimeout(this.clashFadeTimer);
      this.clashFadeTimer = null;
    }
    this.clashLabel?.destroy(true);
    this.clashLabel = undefined;
  }

  /** Soft camera follow of both fighters' center of mass (screen space). */
  private followCom(dtMs: number): void {
    if (this.freezing) return;
    const mx = (this.bodyA.position.x + this.bodyB.position.x) / 2;
    const my = (this.bodyA.position.y + this.bodyB.position.y) / 2;
    const s = this.worldToScreen(mx, my);
    // Blend toward COM so the ring stays readable; don't full-center on scuffles.
    const blend = 0.38;
    const wantX = this.view.centerX + (s.x - this.view.centerX) * blend;
    const wantY = this.view.centerY + (s.y - this.view.centerY) * blend;
    const k = Math.min(1, dtMs / 160);
    this.camFollowX += (wantX - this.camFollowX) * k;
    this.camFollowY += (wantY - this.camFollowY) * k;
    this.scene.cameras.main.centerOn(this.camFollowX, this.camFollowY);
  }

  /** advance simulation; returns true once finished + freeze-frame complete */
  update(dtMs: number): boolean {
    // Wall-clock hitstop restore (time.scale was dropped for 120ms on first contact).
    if (this.hitstopUntil > 0 && performance.now() >= this.hitstopUntil) {
      this.scene.time.timeScale = this.hitstopRestoreScale > 0 ? this.hitstopRestoreScale : 1;
      this.hitstopUntil = 0;
      if (this.pendingFirstContactShake) {
        this.pendingFirstContactShake = false;
        // Heavy C.A.T.S.-style camera crash on release (normal time.scale).
        this.scene.cameras.main.shake(300, 0.032);
        this.scene.tweens.add({
          targets: this.flash,
          alpha: 0,
          duration: 180,
          ease: "Cubic.easeOut",
        });
      }
    }

    if (this.done && this.freezing) {
      // Real-time freeze clock (not physics). 400ms slow-mo drama, then stamp.
      this.freezeElapsed += dtMs;
      this.syncPolys();
      if (!this.winnerStamped && this.freezeElapsed >= this.slowMoMs) {
        this.winnerStamped = true;
        this.stampWinner();
      }
      if (this.freezeElapsed >= this.freezeHoldMs) {
        this.freezing = false;
        // Ease camera back so poster UI is readable and centered.
        const cam = this.scene.cameras.main;
        cam.pan(this.view.centerX, this.view.centerY, 220, "Cubic.easeOut");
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

    // During hitstop: freeze physics/sim (spectacle only). Keep polys locked.
    if (this.hitstopUntil > 0 && performance.now() < this.hitstopUntil) {
      this.syncPolys();
      return false;
    }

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
      if (ringout) {
        this.liveWinnerId = ringout.winner;
        this.done = true;
        break;
      }
      if (this.elapsedMs >= MAX_FIGHT_MS) {
        this.liveWinnerId = timeoutWinner(
          this.bodyA,
          this.bodyB,
          this.fighterA,
          this.fighterB
        ).winner;
        this.done = true;
        break;
      }
    }

    this.syncPolys();
    this.followCom(dtMs);

    // Subtle continuous dust at the ring floor during the live fight.
    if (!this.done) {
      this.dustAcc += dtMs;
      if (this.dustAcc >= 90) {
        this.dustAcc = 0;
        this.spawnArenaDust();
      }
    }

    if (this.done && !this.freezeStarted) {
      this.freezeStarted = true;
      this.freezing = true;
      this.freezeElapsed = 0;
      this.winnerStamped = false;
      this.clearHitstop();
      this.beginFinishFreeze();
      return false;
    }
    if (this.done) return true;
    return false;
  }

  /**
   * Finish sequence: 400ms slow-mo zoom on winner, then WINNER stamp + confetti.
   * Server result remains authority for which poly is the winner.
   */
  private resolvedWinnerId(): string {
    return this.liveWinnerId ?? this.replay.result.winner;
  }

  private beginFinishFreeze(): void {
    const winnerIsA = this.resolvedWinnerId() === this.fighterA.drawingId;
    const winPoly = winnerIsA ? this.polyA : this.polyB;
    const losePoly = winnerIsA ? this.polyB : this.polyA;
    const wx = winPoly.x;
    const wy = winPoly.y;

    // Soft dim on loser (stretched for slow-mo window).
    this.scene.tweens.add({
      targets: losePoly,
      alpha: 0.35,
      duration: this.slowMoMs,
      ease: "Cubic.easeOut",
    });
    // Winner slow pulse during the 400ms freeze.
    this.scene.tweens.add({
      targets: winPoly,
      scaleX: 1.1,
      scaleY: 1.1,
      duration: this.slowMoMs,
      ease: "Sine.easeOut",
    });

    // Camera eases toward winner over the slow-mo window.
    const cam = this.scene.cameras.main;
    cam.pan(wx, wy, this.slowMoMs, "Cubic.easeOut");
    this.scene.tweens.add({
      targets: cam,
      zoom: 1.4,
      duration: this.slowMoMs + 80,
      ease: "Cubic.easeOut",
    });

    // Soft ink mist during slow-mo (full confetti waits for the stamp).
    inkSplashBurst(this.scene, wx, wy, 10, COLORS.ink);
    impactThwack(0.55);
    cam.shake(100, 0.005);
  }

  /** Rubber-stamp WINNER over the frozen frame after slow-mo. */
  private stampWinner(): void {
    const winnerIsA = this.resolvedWinnerId() === this.fighterA.drawingId;
    const winPoly = winnerIsA ? this.polyA : this.polyB;
    if (!winPoly.active) return;

    const wx = winPoly.x;
    const wy = winPoly.y - 52;
    const cam = this.scene.cameras.main;

    stampThud();
    cam.shake(160, 0.01);
    confettiBurst(this.scene, winPoly.x, winPoly.y, 36);
    inkSplashBurst(this.scene, winPoly.x, winPoly.y, 14, COLORS.blood);
    inkSplashBurst(this.scene, winPoly.x, winPoly.y, 10, COLORS.gold);

    // Reward layer: stars + ink points over the stamp
    const youWon = this.resolvedWinnerId() === this.fighterA.drawingId;
    const margin = this.replay.result.marginType;
    const stars = fightStars({
      won: youWon,
      margin,
      durationMs: this.replay.result.durationMs,
    });
    const pts = fightPoints({
      won: youWon,
      stars,
      margin,
    });
    if (youWon) markMission("spar");

    // Stamp pad + WINNER ink text.
    const pad = this.scene.add
      .rectangle(wx, wy, 168, 40, COLORS.paperShadow, 0.92)
      .setStrokeStyle(3, COLORS.blood, 0.95)
      .setAngle(-8)
      .setDepth(60)
      .setScale(0.35)
      .setAlpha(0);
    const label = inkText(this.scene, wx, wy - 3, youWon ? "WINNER" : "LOST", {
      size: 7,
      color: COLORS.blood,
      align: "center",
    });
    label.setDepth(61).setAngle(-8).setScale(0.4).setAlpha(0);
    const reward = inkText(this.scene, wx, wy + 36, `${starGlyphs(stars)}  ${pts} PTS`, {
      size: 4.5,
      color: COLORS.gold,
      align: "center",
    });
    reward.setDepth(61).setAlpha(0);

    this.winnerStamp = this.scene.add.container(0, 0, [pad, label, reward]).setDepth(60);

    this.scene.tweens.add({
      targets: [pad, label],
      alpha: 1,
      scale: 1,
      angle: -3,
      duration: 280,
      ease: "Back.easeOut",
    });
    this.scene.tweens.add({
      targets: reward,
      alpha: 1,
      y: wy + 32,
      duration: 320,
      delay: 120,
      ease: "Back.easeOut",
    });

    // Second + third confetti waves on strong wins
    this.scene.time.delayedCall(160, () => {
      if (!winPoly.active) return;
      confettiBurst(this.scene, winPoly.x, winPoly.y - 20, 18);
    });
    if (youWon && stars >= 2) {
      this.scene.time.delayedCall(320, () => {
        if (!winPoly.active) return;
        confettiBurst(this.scene, winPoly.x, winPoly.y + 10, 22);
      });
    }
  }

  get winner(): string {
    return this.resolvedWinnerId();
  }

  destroy(): void {
    this.clearHitstop();
    this.clearClashFx();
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
    this.winnerStamp?.destroy(true);
    this.winnerStamp = undefined;
    // Leave camera clean for poster / next scene.
    const cam = this.scene.cameras.main;
    cam.setZoom(1);
    cam.setScroll(0, 0);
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
