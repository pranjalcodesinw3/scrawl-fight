/**
 * SCRAWL BRAWL — moderation gate (spec §8). Layered defense: fixed 1-bit
 * coarse canvas + no text tool (structural, enforced by the client not
 * offering a text tool + the mask packing itself), submission-shape
 * validation, a heuristic pre-filter, and a human mod queue (server/core
 * approve/reject via the pending hash — see routes/forms.ts).
 */
import type { DrawSubmission, Stroke } from "../../shared/types";
import {
  CANVAS_LOGICAL_SIZE,
  MAX_FILL_RATIO,
  MAX_POINTS_PER_STROKE,
  MAX_STROKES,
  MIN_INK_BBOX_AREA,
  MIN_INK_PIXELS,
  RASTER_SIZE,
} from "../../shared/constants";

export type ModerationResult = { ok: true } | { ok: false; reason: string };

const ok = (): ModerationResult => ({ ok: true });
const fail = (reason: string): ModerationResult => ({ ok: false, reason });

// ---------------------------------------------------------------------------
// Mask packing — 1 bit/px, row-major, MSB-first. Shared wire format with the
// client's canvas.ts (packMask / unpackMask must agree exactly).
// ---------------------------------------------------------------------------

export function unpackMask(base64: string, w: number, h: number): Uint8Array {
  const bytes = base64ToBytes(base64);
  const total = w * h;
  const out = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const byteIdx = i >> 3;
    const bitIdx = 7 - (i & 7);
    const byte = byteIdx < bytes.length ? bytes[byteIdx]! : 0;
    out[i] = (byte >> bitIdx) & 1;
  }
  return out;
}

function base64ToBytes(s: string): Uint8Array {
  // Node has Buffer; browser code never calls this (server-only decode path).
  return new Uint8Array(Buffer.from(s, "base64"));
}

// ---------------------------------------------------------------------------
// Submission shape validation (spec §3 budgets)
// ---------------------------------------------------------------------------

function validateStroke(stroke: Stroke): boolean {
  if (!Array.isArray(stroke) || stroke.length === 0 || stroke.length > MAX_POINTS_PER_STROKE) return false;
  for (const p of stroke) {
    if (!Array.isArray(p) || p.length !== 2) return false;
    const [x, y] = p;
    if (typeof x !== "number" || typeof y !== "number") return false;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (x < 0 || x > CANVAS_LOGICAL_SIZE || y < 0 || y > CANVAS_LOGICAL_SIZE) return false;
  }
  return true;
}

export function validateSubmissionShape(body: DrawSubmission): ModerationResult {
  if (!body || !Array.isArray(body.strokes)) return fail("MISSING_STROKES");
  if (body.strokes.length === 0) return fail("EMPTY_DRAWING");
  if (body.strokes.length > MAX_STROKES) return fail("TOO_MANY_STROKES");
  for (const s of body.strokes) {
    if (!validateStroke(s)) return fail("BAD_STROKE");
  }
  if (typeof body.mask !== "string" || body.mask.length === 0) return fail("MISSING_MASK");
  const expectedBytes = Math.ceil((RASTER_SIZE * RASTER_SIZE) / 8);
  let decoded: Uint8Array;
  try {
    decoded = base64ToBytes(body.mask);
  } catch {
    return fail("BAD_MASK_ENCODING");
  }
  if (decoded.length < expectedBytes) return fail("MASK_TOO_SMALL");
  return ok();
}

// ---------------------------------------------------------------------------
// Heuristic pre-filter (spec §8): reject near-solid-fill and bbox-degenerate
// submissions before they ever enter the pending queue.
// ---------------------------------------------------------------------------

export interface HeuristicStats {
  fillRatio: number;
  bboxArea: number;
  inkPixels: number;
}

export function computeHeuristicStats(mask: Uint8Array, w: number, h: number): HeuristicStats {
  let inkPixels = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] === 0) continue;
      inkPixels++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const bboxArea = inkPixels === 0 ? 0 : (maxX - minX + 1) * (maxY - minY + 1);
  return { fillRatio: inkPixels / (w * h), bboxArea, inkPixels };
}

export function heuristicFilter(mask: Uint8Array, w: number, h: number): ModerationResult {
  const stats = computeHeuristicStats(mask, w, h);
  if (stats.inkPixels < MIN_INK_PIXELS) return fail("BLANK_OR_NEAR_BLANK");
  if (stats.bboxArea < MIN_INK_BBOX_AREA) return fail("DEGENERATE_BBOX");
  if (stats.fillRatio > MAX_FILL_RATIO) return fail("FILL_RATIO_TOO_HIGH");
  return ok();
}
