/**
 * SCRAWL BRAWL — shared fighter ink silhouette from traced vertices.
 * Used on Bracket rows, Home last-scrawl, and Draw result celebration so
 * the doodle always reads as the fighter body, never just a nickname.
 */
import * as Phaser from "phaser";
import type { Fighter, Vertex } from "../../shared/types";
import { FOOTPRINT } from "../../shared/constants";
import { COLORS } from "./palette";

export interface SilhouetteOpts {
  /** max bounding box in screen px (default 36). */
  size?: number;
  fill?: number;
  fillAlpha?: number;
  stroke?: number;
  strokeWidth?: number;
  /** chalk/blood winner ring around the silhouette. */
  winner?: boolean;
  winnerColor?: number;
}

/**
 * Build a centered ink blob from local-space vertices (FOOTPRINT footprint).
 * Returns a Container at (x,y); empty placeholder if vertices missing.
 */
export function fighterSilhouette(
  scene: Phaser.Scene,
  vertices: Vertex[] | undefined,
  x: number,
  y: number,
  opts: SilhouetteOpts = {}
): Phaser.GameObjects.Container {
  const size = opts.size ?? 36;
  const fill = opts.fill ?? COLORS.ink;
  const fillAlpha = opts.fillAlpha ?? 0.92;
  const stroke = opts.stroke ?? COLORS.ink;
  const strokeWidth = opts.strokeWidth ?? 1.5;
  const container = scene.add.container(x, y);

  if (!vertices || vertices.length < 3) {
    // Tiny ink blob placeholder when fighter data is missing.
    const blob = scene.add.circle(0, 0, size * 0.22, COLORS.inkSoft, 0.45);
    container.add(blob);
    return container;
  }

  const scale = size / FOOTPRINT;
  const pts = vertices.flatMap(([vx, vy]) => [vx * scale, vy * scale]);
  const poly = scene.add.polygon(0, 0, pts, fill, fillAlpha);
  poly.setStrokeStyle(strokeWidth, stroke, 1);
  poly.setOrigin(0.5, 0.5);
  container.add(poly);

  if (opts.winner) {
    const ringColor = opts.winnerColor ?? COLORS.blood;
    const ring = scene.add.circle(0, 0, size * 0.58, ringColor, 0).setStrokeStyle(2.5, ringColor, 0.95);
    container.add(ring);
    // Soft outer chalk halo.
    const halo = scene.add.circle(0, 0, size * 0.68, COLORS.chalk, 0).setStrokeStyle(1.5, COLORS.chalk, 0.45);
    container.add(halo);
  }

  return container;
}

export function fighterSilhouetteFrom(
  scene: Phaser.Scene,
  fighter: Fighter | undefined,
  x: number,
  y: number,
  opts: SilhouetteOpts = {}
): Phaser.GameObjects.Container {
  return fighterSilhouette(scene, fighter?.vertices, x, y, opts);
}

/** Compact localStorage key for the player's most recent scrawl (client-only preview). */
export const LAST_FIGHTER_KEY = "scrawl-brawl:last-fighter";

export type LastFighterSnap = {
  drawingId: string;
  nickname: string;
  vertices: Vertex[];
  mass: number;
  reach: number;
  staminaCap: number;
  critChance: number;
};

export function saveLastFighter(fighter: Fighter): void {
  try {
    const snap: LastFighterSnap = {
      drawingId: fighter.drawingId,
      nickname: fighter.nickname,
      vertices: fighter.vertices,
      mass: fighter.stats.mass,
      reach: fighter.stats.reach,
      staminaCap: fighter.stats.staminaCap,
      critChance: fighter.stats.critChance,
    };
    localStorage.setItem(LAST_FIGHTER_KEY, JSON.stringify(snap));
  } catch (err) {
    console.error("[fighterInk] saveLastFighter failed:", err);
  }
}

export function loadLastFighter(): LastFighterSnap | null {
  try {
    const raw = localStorage.getItem(LAST_FIGHTER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastFighterSnap;
    if (!parsed?.vertices || !Array.isArray(parsed.vertices) || parsed.vertices.length < 3) return null;
    return parsed;
  } catch (err) {
    console.error("[fighterInk] loadLastFighter failed:", err);
    return null;
  }
}

/**
 * Brief ink-splash particle burst (uses tex-splat if available, else graphics dots).
 */
export function inkSplashBurst(
  scene: Phaser.Scene,
  x: number,
  y: number,
  count = 14,
  tint: number = COLORS.ink
): void {
  const hasSplat = scene.textures.exists("tex-splat");
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
    const dist = 28 + Math.random() * 70;
    const targetX = x + Math.cos(angle) * dist;
    const targetY = y + Math.sin(angle) * dist;
    const scale = 0.35 + Math.random() * 0.55;

    let blob: Phaser.GameObjects.GameObject & { setAlpha: (a: number) => unknown; destroy: () => void };
    if (hasSplat) {
      const img = scene.add.image(x, y, "tex-splat").setScale(scale * 0.6).setTint(tint).setAlpha(0.9);
      blob = img;
      scene.tweens.add({
        targets: img,
        x: targetX,
        y: targetY,
        scale: scale * 0.15,
        alpha: 0,
        duration: 420 + Math.random() * 280,
        ease: "Cubic.easeOut",
        onComplete: () => img.destroy(),
      });
    } else {
      const r = 3 + Math.random() * 6;
      const circ = scene.add.circle(x, y, r, tint, 0.85);
      blob = circ;
      scene.tweens.add({
        targets: circ,
        x: targetX,
        y: targetY,
        scale: 0.2,
        alpha: 0,
        duration: 400 + Math.random() * 260,
        ease: "Cubic.easeOut",
        onComplete: () => circ.destroy(),
      });
    }
    void blob;
  }
}

/**
 * Confetti-style multi-color scrap burst for submit fanfare / victory stamp.
 */
export function confettiBurst(
  scene: Phaser.Scene,
  x: number,
  y: number,
  count = 28
): void {
  const palette = [COLORS.ink, COLORS.blood, COLORS.gold, COLORS.chalk, COLORS.paperShadow];
  for (let i = 0; i < count; i++) {
    const color = palette[i % palette.length]!;
    const px = x + (Math.random() - 0.5) * 36;
    const py = y + (Math.random() - 0.5) * 24;
    const w = 3 + Math.random() * 6;
    const h = 2 + Math.random() * 5;
    const piece = scene.add
      .rectangle(px, py, w, h, color, 0.95)
      .setRotation(Math.random() * Math.PI)
      .setDepth(40);
    const driftX = (Math.random() - 0.5) * 180;
    const driftY = 40 + Math.random() * 140;
    scene.tweens.add({
      targets: piece,
      x: px + driftX,
      y: py + driftY,
      rotation: piece.rotation + (Math.random() - 0.5) * 5,
      alpha: 0,
      duration: 550 + Math.random() * 450,
      ease: "Cubic.easeOut",
      onComplete: () => piece.destroy(),
    });
  }
}
