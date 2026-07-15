/**
 * SCRAWL BRAWL — procedural "ink on paper" texture atlas (spec §11) plus
 * rich static art helpers (art-bg, art-logo, art-ink-sheet) loaded in Boot.
 */
import * as Phaser from "phaser";
import { COLORS } from "./palette";

/** Texture keys for rich art preloaded in Boot. */
export const ART = {
  bg: "art-bg",
  logo: "art-logo",
  inkSheet: "art-ink-sheet",
} as const;

/** Named crops on art-ink-sheet (720x720 concept sheet). */
export const INK_FRAMES = {
  splat: "ink-splat",
  stamp: "ink-stamp",
  pen: "ink-pen",
  splash: "ink-splash",
} as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function paperTexture(scene: Phaser.Scene, key: string, w: number, h: number): void {
  const canvas = scene.textures.createCanvas(key, w, h);
  if (!canvas) return;
  const ctx = canvas.getContext();
  ctx.fillStyle = `#${COLORS.paper.toString(16).padStart(6, "0")}`;
  ctx.fillRect(0, 0, w, h);
  const rng = mulberry32(1337);
  for (let i = 0; i < (w * h) / 6; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const shade = rng() > 0.5 ? COLORS.paperShadow : COLORS.paper;
    ctx.fillStyle = `#${shade.toString(16).padStart(6, "0")}`;
    ctx.globalAlpha = 0.12 + rng() * 0.1;
    ctx.fillRect(x, y, 1, 1);
  }
  ctx.globalAlpha = 1;
  canvas.refresh();
}

function inkSplatTexture(scene: Phaser.Scene, key: string, size: number): void {
  const canvas = scene.textures.createCanvas(key, size, size);
  if (!canvas) return;
  const ctx = canvas.getContext();
  const rng = mulberry32(42);
  ctx.fillStyle = `#${COLORS.ink.toString(16).padStart(6, "0")}`;
  const cx = size / 2;
  const cy = size / 2;
  ctx.beginPath();
  const points = 10;
  for (let i = 0; i <= points; i++) {
    const angle = (i / points) * Math.PI * 2;
    const r = size * (0.28 + rng() * 0.18);
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  for (let i = 0; i < 6; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = size * (0.3 + rng() * 0.25);
    const r = size * (0.03 + rng() * 0.05);
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, r, 0, Math.PI * 2);
    ctx.fill();
  }
  canvas.refresh();
}

function ringTexture(scene: Phaser.Scene, key: string, diameter: number): void {
  const canvas = scene.textures.createCanvas(key, diameter, diameter);
  if (!canvas) return;
  const ctx = canvas.getContext();
  const rng = mulberry32(7);
  ctx.strokeStyle = `#${COLORS.chalk.toString(16).padStart(6, "0")}`;
  ctx.lineWidth = 4;
  ctx.beginPath();
  const cx = diameter / 2;
  const cy = diameter / 2;
  const r = diameter / 2 - 6;
  const steps = 96;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const jitter = (rng() - 0.5) * 3;
    const px = cx + Math.cos(angle) * (r + jitter);
    const py = cy + Math.sin(angle) * (r + jitter);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();
  canvas.refresh();
}

/** Register named crops on art-ink-sheet once the texture has loaded. */
export function registerInkSheetFrames(scene: Phaser.Scene): void {
  if (!scene.textures.exists(ART.inkSheet)) return;
  const tex = scene.textures.get(ART.inkSheet);
  // Source index 0 = the loaded image. Crops match the 720x720 concept sheet.
  if (!tex.has(INK_FRAMES.splat)) tex.add(INK_FRAMES.splat, 0, 12, 12, 230, 220);
  if (!tex.has(INK_FRAMES.stamp)) tex.add(INK_FRAMES.stamp, 0, 490, 8, 220, 250);
  if (!tex.has(INK_FRAMES.pen)) tex.add(INK_FRAMES.pen, 0, 8, 450, 270, 260);
  if (!tex.has(INK_FRAMES.splash)) tex.add(INK_FRAMES.splash, 0, 460, 480, 250, 230);
}

export function buildTextures(scene: Phaser.Scene): void {
  if (!scene.textures.exists("tex-paper")) paperTexture(scene, "tex-paper", 390, 844);
  if (!scene.textures.exists("tex-splat")) inkSplatTexture(scene, "tex-splat", 48);
  if (!scene.textures.exists("tex-ring")) ringTexture(scene, "tex-ring", 320);
  registerInkSheetFrames(scene);
}

/**
 * Full-stage paper background. Prefers rich art-bg with a soft cream wash so
 * ink text stays readable; falls back to procedural tex-paper.
 */
export function addPaperBg(scene: Phaser.Scene): void {
  const w = scene.scale.width;
  const h = scene.scale.height;
  if (scene.textures.exists(ART.bg)) {
    scene.add.image(0, 0, ART.bg).setOrigin(0, 0).setDisplaySize(w, h);
    // Soft white/cream wash over the busy ink art so UI ink stays readable.
    scene.add.rectangle(0, 0, w, h, 0xffffff, 0.38).setOrigin(0, 0);
    scene.add.rectangle(0, 0, w, h, COLORS.paper, 0.42).setOrigin(0, 0);
    return;
  }
  if (scene.textures.exists("tex-paper")) {
    scene.add.image(0, 0, "tex-paper").setOrigin(0, 0);
    return;
  }
  scene.add.rectangle(0, 0, w, h, COLORS.paper, 1).setOrigin(0, 0);
}

/**
 * Corner flourishes and splash stamps from art-ink-sheet. No-op if unloaded.
 * Depth stays behind UI (call right after addPaperBg).
 */
export function addInkFlourishes(scene: Phaser.Scene): void {
  if (!scene.textures.exists(ART.inkSheet)) return;
  const w = scene.scale.width;
  const h = scene.scale.height;

  const stamp = (frame: string, x: number, y: number, size: number, alpha: number, ox = 0.5, oy = 0.5, angle = 0) => {
    if (!scene.textures.get(ART.inkSheet).has(frame)) return;
    const img = scene.add.image(x, y, ART.inkSheet, frame).setOrigin(ox, oy).setAlpha(alpha);
    img.setDisplaySize(size, size);
    if (angle) img.setAngle(angle);
  };

  // Top-left ink splat
  stamp(INK_FRAMES.splat, 8, 8, 108, 0.2, 0, 0, -6);
  // Top-right rubber stamp
  stamp(INK_FRAMES.stamp, w - 8, 10, 78, 0.16, 1, 0, 8);
  // Bottom-left fountain pen
  stamp(INK_FRAMES.pen, 6, h - 6, 120, 0.18, 0, 1, -12);
  // Bottom-right splash scrap
  stamp(INK_FRAMES.splash, w - 4, h - 4, 118, 0.2, 1, 1, 4);
}

/** Home header logo. Returns the vertical space consumed below y=0 for layout. */
export function addArtLogo(scene: Phaser.Scene, cx: number, cy: number, size = 80): number {
  if (!scene.textures.exists(ART.logo)) return 0;
  scene.add.image(cx, cy, ART.logo).setDisplaySize(size, size).setOrigin(0.5, 0.5);
  return size;
}
