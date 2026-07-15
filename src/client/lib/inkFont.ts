/**
 * SCRAWL BRAWL — hand-stamped ink glyphs (spec §11): "no default system font
 * ever appears on screen." Every HUD character is stamped from a hand-authored
 * 5x7 stencil, rendered as small ink blots (not text glyphs), matching the
 * hand-lettered bitmap font technique poppedcorn's pixels.tsx used (an SVG
 * path per character) — reimplemented here as a dot-stencil since we render
 * through Phaser Graphics rather than SVG.
 */
import * as Phaser from "phaser";
import { COLORS } from "./palette";
import { GLYPH_COLS, GLYPH_ROWS, GLYPHS, inkJitter as jitter } from "./inkGlyphs";

export interface InkTextOptions {
  size?: number; // px per glyph cell
  color?: number;
  align?: "left" | "center";
  letterSpacing?: number;
}

/** Renders `text` as hand-stamped ink blots. Only chars in GLYPHS render (others become blank cells). */
export function inkText(scene: Phaser.Scene, x: number, y: number, text: string, opts: InkTextOptions = {}): Phaser.GameObjects.Container {
  const size = opts.size ?? 6;
  const color = opts.color ?? COLORS.ink;
  const spacing = opts.letterSpacing ?? 1.4;
  const glyphWidth = GLYPH_COLS * size + spacing * size;

  const container = scene.add.container(x, y);
  const chars = text.toUpperCase().split("");
  const totalWidth = chars.length * glyphWidth;
  const startX = opts.align === "center" ? -totalWidth / 2 : 0;

  chars.forEach((ch, charIdx) => {
    const rows = GLYPHS[ch] ?? GLYPHS[" "]!;
    const gx = startX + charIdx * glyphWidth;
    for (let row = 0; row < GLYPH_ROWS; row++) {
      const line = rows[row] ?? "";
      for (let col = 0; col < GLYPH_COLS; col++) {
        if (line[col] !== "#") continue;
        const seed = charIdx * 131 + row * 7 + col;
        const jx = (jitter(seed) - 0.5) * size * 0.18;
        const jy = (jitter(seed + 99) - 0.5) * size * 0.18;
        const r = size * (0.46 + jitter(seed + 7) * 0.12);
        const blot = scene.add.circle(gx + col * size + jx, row * size + jy, r, color);
        container.add(blot);
      }
    }
  });

  return container;
}

/** width in px a given text would occupy at `size`, useful for layout before rendering. */
export function inkTextWidth(text: string, size = 6, letterSpacing = 1.4): number {
  const glyphWidth = GLYPH_COLS * size + letterSpacing * size;
  return text.length * glyphWidth;
}
