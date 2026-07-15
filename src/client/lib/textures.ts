/**
 * SCRAWL BRAWL — procedural "ink on paper" texture atlas (spec §11). Built
 * once at boot from an offscreen canvas, the same idiom SIEGE's
 * client/lib/textures.ts uses, so no static art assets are required.
 */
import * as Phaser from "phaser";
import { COLORS } from "./palette";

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

export function buildTextures(scene: Phaser.Scene): void {
  if (!scene.textures.exists("tex-paper")) paperTexture(scene, "tex-paper", 390, 844);
  if (!scene.textures.exists("tex-splat")) inkSplatTexture(scene, "tex-splat", 48);
  if (!scene.textures.exists("tex-ring")) ringTexture(scene, "tex-ring", 320);
}
