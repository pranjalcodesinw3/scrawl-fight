/**
 * SCRAWL BRAWL — fight replay playback (spec §6): pure keyframe lerp fallback.
 * Prefer createFightPlayer() in liveFight.ts which re-runs Phaser Matter when
 * seed + vertices are available; this class only interpolates the server's
 * recorded trajectory when live init fails or data is incomplete.
 *
 * Rebuilds the two traced polygons statically and lerps position / slerps
 * angle per body from the unpacked 20Hz sample columns. Closing-approach
 * peaks fire impact flash + camera shake so hits still read as contact.
 */
import * as Phaser from "phaser";
import type { Fighter, FightReplay } from "../../shared/types";
import { FIGHTER_A_ID, FIGHTER_B_ID, RING_RADIUS } from "../../shared/constants";
import { unpackFrames, type Frame } from "../../shared/replayCodec";
import { COLORS } from "./palette";
import { inkSplashBurst } from "./fighterInk";
import { impactThwack } from "./inkSfx";

type Pose = { t: number; x: number; y: number; angle: number };

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function poseAt(samples: Pose[], pt: number): Pose | null {
  if (samples.length === 0) return null;
  const first = samples[0]!;
  if (pt <= first.t) return first;
  const last = samples[samples.length - 1]!;
  if (pt >= last.t) return last;
  for (let i = 0; i < samples.length - 1; i++) {
    const s0 = samples[i]!;
    const s1 = samples[i + 1]!;
    if (pt >= s0.t && pt <= s1.t) {
      const span = s1.t - s0.t || 1;
      const f = (pt - s0.t) / span;
      return {
        t: pt,
        x: s0.x + (s1.x - s0.x) * f,
        y: s0.y + (s1.y - s0.y) * f,
        angle: lerpAngle(s0.angle, s1.angle, f),
      };
    }
  }
  return last;
}

export interface RingView {
  centerX: number;
  centerY: number;
  /** screen px per world unit */
  scale: number;
}

/** World-unit distance below which a closing approach counts as impact. */
const IMPACT_DIST = 52;
/** Minimum approach speed (wu/s) to fire juice. */
const IMPACT_APPROACH = 18;
/** Cooldown between impact flashes (ms of playback time). */
const IMPACT_COOLDOWN_MS = 280;

export class FightReplayPlayer {
  private readonly frames: Frame[];
  private readonly timelines = new Map<number, Pose[]>();
  private readonly polyA: Phaser.GameObjects.Polygon;
  private readonly polyB: Phaser.GameObjects.Polygon;
  private readonly ringGfx: Phaser.GameObjects.Graphics;
  private readonly flash: Phaser.GameObjects.Rectangle;

  private pt = 0;
  private readonly duration: number;
  private done = false;

  private prevDist = Number.POSITIVE_INFINITY;
  private lastImpactAt = -9999;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly replay: FightReplay,
    fighterA: Fighter,
    fighterB: Fighter,
    private readonly view: RingView
  ) {
    this.frames = unpackFrames(replay.frames);
    for (const f of this.frames) {
      for (const s of f.samples) {
        let tl = this.timelines.get(s.bodyId);
        if (!tl) {
          tl = [];
          this.timelines.set(s.bodyId, tl);
        }
        tl.push({ t: f.t, x: s.x, y: s.y, angle: s.angle });
      }
    }
    const lastT = this.frames.length > 0 ? this.frames[this.frames.length - 1]!.t : 0;
    this.duration = lastT + 400;

    this.ringGfx = scene.add.graphics();
    this.drawRing();

    this.polyA = this.buildFighterPoly(fighterA, COLORS.ink);
    this.polyB = this.buildFighterPoly(fighterB, COLORS.blood);

    // Full-screen paper flash for impacts (starts invisible).
    this.flash = scene.add
      .rectangle(scene.scale.width / 2, scene.scale.height / 2, scene.scale.width, scene.scale.height, COLORS.blood, 0)
      .setDepth(50)
      .setAlpha(0);
  }

  private drawRing(): void {
    this.ringGfx.lineStyle(4, COLORS.chalk, 0.9);
    this.ringGfx.strokeCircle(this.view.centerX, this.view.centerY, RING_RADIUS * this.view.scale);
  }

  private buildFighterPoly(fighter: Fighter, color: number): Phaser.GameObjects.Polygon {
    const pts = fighter.vertices.flatMap(([x, y]) => [x * this.view.scale, y * this.view.scale]);
    const poly = this.scene.add.polygon(this.view.centerX, this.view.centerY, pts, color, 0.92);
    poly.setStrokeStyle(2, COLORS.ink, 1);
    poly.setOrigin(0.5, 0.5);
    return poly;
  }

  /** advance playback; returns true once finished (fires only once) */
  update(dtMs: number): boolean {
    if (this.done) return true;
    const prevPt = this.pt;
    this.pt += dtMs;

    this.applyPose(FIGHTER_A_ID, this.polyA);
    this.applyPose(FIGHTER_B_ID, this.polyB);
    this.detectImpact(prevPt, dtMs);

    if (this.pt >= this.duration) {
      this.done = true;
      return true;
    }
    return false;
  }

  private applyPose(bodyId: number, poly: Phaser.GameObjects.Polygon): void {
    const tl = this.timelines.get(bodyId);
    if (!tl) return;
    const p = poseAt(tl, this.pt);
    if (!p) return;
    poly.setPosition(this.view.centerX + p.x * this.view.scale, this.view.centerY + p.y * this.view.scale);
    poly.setRotation(p.angle);
  }

  private detectImpact(prevPt: number, dtMs: number): void {
    const a = poseAt(this.timelines.get(FIGHTER_A_ID) ?? [], this.pt);
    const b = poseAt(this.timelines.get(FIGHTER_B_ID) ?? [], this.pt);
    if (!a || !b) return;

    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dist = Math.hypot(dx, dy);
    const dtSec = Math.max(dtMs, 1) / 1000;
    const approach = (this.prevDist - dist) / dtSec;

    if (
      dist < IMPACT_DIST &&
      approach > IMPACT_APPROACH &&
      this.pt - this.lastImpactAt > IMPACT_COOLDOWN_MS
    ) {
      this.lastImpactAt = this.pt;
      this.fireImpact((a.x + b.x) / 2, (a.y + b.y) / 2, approach);
    }
    this.prevDist = dist;
    void prevPt;
  }

  private fireImpact(worldX: number, worldY: number, approach: number): void {
    const sx = this.view.centerX + worldX * this.view.scale;
    const sy = this.view.centerY + worldY * this.view.scale;
    const intensity = Math.min(1, approach / 80);

    impactThwack(intensity);

    // Camera punch.
    this.scene.cameras.main.shake(90 + intensity * 70, 0.004 + intensity * 0.008);

    // Blood/ink paper flash.
    this.flash.setAlpha(0.18 + intensity * 0.22);
    this.scene.tweens.add({
      targets: this.flash,
      alpha: 0,
      duration: 120 + intensity * 80,
      ease: "Cubic.easeOut",
    });

    // Small ink burst at contact point.
    inkSplashBurst(this.scene, sx, sy, 6 + Math.floor(intensity * 6), COLORS.ink);
  }

  get winner(): string {
    return this.replay.result.winner;
  }

  destroy(): void {
    this.ringGfx.destroy();
    this.polyA.destroy();
    this.polyB.destroy();
    this.flash.destroy();
  }
}
