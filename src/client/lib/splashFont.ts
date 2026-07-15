/**
 * SCRAWL BRAWL — splash-page ink text (spec §11 / §12: no default system
 * font, and splash.html must stay light — no Phaser). Renders the same
 * hand-stamped glyph stencils (lib/inkGlyphs.ts) as a plain inline SVG.
 */
import { GLYPH_COLS, GLYPH_ROWS, GLYPHS, inkJitter } from "./inkGlyphs";

export interface SplashTextOptions {
  size?: number;
  color?: string;
  letterSpacing?: number;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export function renderInkSVG(text: string, opts: SplashTextOptions = {}): SVGSVGElement {
  const size = opts.size ?? 8;
  const color = opts.color ?? "#1c1a16";
  const spacing = opts.letterSpacing ?? 1.4;
  const glyphWidth = GLYPH_COLS * size + spacing * size;

  const chars = text.toUpperCase().split("");
  const width = Math.max(1, chars.length * glyphWidth);
  const height = GLYPH_ROWS * size;

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", text);

  chars.forEach((ch, charIdx) => {
    const rows = GLYPHS[ch] ?? GLYPHS[" "]!;
    const gx = charIdx * glyphWidth;
    for (let row = 0; row < GLYPH_ROWS; row++) {
      const line = rows[row] ?? "";
      for (let col = 0; col < GLYPH_COLS; col++) {
        if (line[col] !== "#") continue;
        const seed = charIdx * 131 + row * 7 + col;
        const jx = (inkJitter(seed) - 0.5) * size * 0.18;
        const jy = (inkJitter(seed + 99) - 0.5) * size * 0.18;
        const r = size * (0.46 + inkJitter(seed + 7) * 0.12);
        const circle = document.createElementNS(SVG_NS, "circle");
        circle.setAttribute("cx", String(gx + col * size + jx));
        circle.setAttribute("cy", String(row * size + jy));
        circle.setAttribute("r", String(r));
        circle.setAttribute("fill", color);
        svg.appendChild(circle);
      }
    }
  });

  return svg;
}

/** Replaces `el`'s children with a rendered ink-stamped SVG of `text`. */
export function setInkText(el: HTMLElement, text: string, opts: SplashTextOptions = {}): void {
  el.replaceChildren(renderInkSVG(text, opts));
}
