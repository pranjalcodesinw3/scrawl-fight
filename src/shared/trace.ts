/**
 * SCRAWL BRAWL — the tracing pipeline (spec §4, §5). ISOLATED, PURE module:
 * no matter-js, no DOM, no server/client framework imports. Turns a 1-bit
 * raster mask into a physics-ready polygon plus derived fighter stats.
 *
 * Pipeline (spec §4):
 *   1. morphological close  (dilate -> fill enclosed holes -> erode)
 *   2. marching squares      (iso-contour extraction at threshold 0.5)
 *   3. RDP simplify          (target 12-40 vertices)
 *   4. simple-polygon guarantee (convex-hull fallback if self-intersecting)
 *   5. normalize to FOOTPRINT x FOOTPRINT world-unit footprint
 *
 * Stats (mass/reach) are derived from the RAW traced contour in mask-pixel
 * space, BEFORE the footprint rescale — the rescale exists purely to keep
 * ring placement fair across differently-sized drawings, and must not wash
 * out the stat differences the rescale would otherwise erase.
 *
 * A drawing must never hard-fail tracing: every step below has a total
 * (always-terminates, always-returns-a-valid-polygon) fallback path, per
 * the spec's explicit binding requirement.
 */
import {
  FOOTPRINT,
  MASS_MAX,
  MASS_MIN,
  MIN_CONTOUR_AREA_FRACTION,
  MIN_VERTICES,
  MORPH_RADIUS,
  RDP_BASE_EPSILON,
  REACH_MAX,
  REACH_MIN,
  STAMINA_MAX,
  STAMINA_MIN,
  STAMINA_STROKE_MAX,
  STAMINA_STROKE_MIN,
  TARGET_MAX_VERTICES,
} from "./constants";

export type TracePoint = [x: number, y: number];

export interface TraceResult {
  /** simplified, simple, footprint-normalized polygon, local space centered near the origin. */
  vertices: TracePoint[];
  mass: number;
  reach: number;
  stamina: number;
  /** area of the raw traced contour as a fraction of the mask canvas area, in [0,1]; debug/test aid. */
  area: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// ---------------------------------------------------------------------------
// 1. Morphological close
// ---------------------------------------------------------------------------

function diskOffsets(radius: number): TracePoint[] {
  const out: TracePoint[] = [];
  const r2 = radius * radius;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy <= r2) out.push([dx, dy]);
    }
  }
  return out;
}

export function dilate(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const offsets = diskOffsets(radius);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] === 0) continue;
      for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        out[ny * w + nx] = 1;
      }
    }
  }
  return out;
}

export function erode(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const offsets = diskOffsets(radius);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let keep = true;
      for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h || mask[ny * w + nx] === 0) {
          keep = false;
          break;
        }
      }
      out[y * w + x] = keep ? 1 : 0;
    }
  }
  return out;
}

/** Flood-fills enclosed background (0) regions that are NOT reachable from the border, setting them to 1. */
export function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const reached = new Uint8Array(w * h);
  const queue: number[] = [];
  const push = (x: number, y: number): void => {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const idx = y * w + x;
    if (mask[idx] !== 0 || reached[idx] !== 0) return;
    reached[idx] = 1;
    queue.push(idx);
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }
  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++]!;
    const x = idx % w;
    const y = Math.floor(idx / w);
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }
  const out = new Uint8Array(mask);
  for (let i = 0; i < out.length; i++) {
    if (out[i] === 0 && reached[i] === 0) out[i] = 1;
  }
  return out;
}

export function morphologicalClose(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const dilated = dilate(mask, w, h, radius);
  const filled = fillHoles(dilated, w, h);
  return erode(filled, w, h, radius);
}

// ---------------------------------------------------------------------------
// 2. Marching squares — binary-field iso-contour at threshold 0.5
// ---------------------------------------------------------------------------

// Edge codes: 0=Top 1=Right 2=Bottom 3=Left. Case = tl + 2*tr + 4*br + 8*bl.
const CASE_EDGES: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [], // 0
  [[3, 0]], // 1  tl
  [[0, 1]], // 2  tr
  [[3, 1]], // 3  tl,tr
  [[1, 2]], // 4  br
  [
    [3, 0],
    [1, 2],
  ], // 5  tl,br (saddle)
  [[0, 2]], // 6  tr,br
  [[3, 2]], // 7  tl,tr,br
  [[2, 3]], // 8  bl
  [[0, 2]], // 9  tl,bl
  [
    [0, 1],
    [2, 3],
  ], // 10 tr,bl (saddle)
  [[1, 2]], // 11 tl,tr,bl
  [[3, 1]], // 12 br,bl
  [[0, 1]], // 13 tl,br,bl
  [[3, 0]], // 14 tr,br,bl
  [], // 15
];

function edgePoint(cx: number, cy: number, edge: number): TracePoint {
  switch (edge) {
    case 0:
      return [cx + 0.5, cy];
    case 1:
      return [cx + 1, cy + 0.5];
    case 2:
      return [cx + 0.5, cy + 1];
    default:
      return [cx, cy + 0.5];
  }
}

function pointKey(p: TracePoint): string {
  return `${p[0]},${p[1]}`;
}

interface Segment {
  a: TracePoint;
  b: TracePoint;
}

function buildSegments(mask: Uint8Array, w: number, h: number): Segment[] {
  const segments: Segment[] = [];
  for (let cy = 0; cy < h - 1; cy++) {
    for (let cx = 0; cx < w - 1; cx++) {
      const tl = mask[cy * w + cx]!;
      const tr = mask[cy * w + cx + 1]!;
      const br = mask[(cy + 1) * w + cx + 1]!;
      const bl = mask[(cy + 1) * w + cx]!;
      const caseIdx = tl + tr * 2 + br * 4 + bl * 8;
      const pairs = CASE_EDGES[caseIdx]!;
      for (const [e1, e2] of pairs) {
        segments.push({ a: edgePoint(cx, cy, e1), b: edgePoint(cx, cy, e2) });
      }
    }
  }
  return segments;
}

/** Chains undirected boundary segments into closed polygon loops. */
function chainSegments(segments: Segment[]): TracePoint[][] {
  const adjacency = new Map<string, number[]>();
  const pointOf = new Map<string, TracePoint>();
  segments.forEach((seg, idx) => {
    for (const p of [seg.a, seg.b]) {
      const key = pointKey(p);
      pointOf.set(key, p);
      const list = adjacency.get(key);
      if (list) list.push(idx);
      else adjacency.set(key, [idx]);
    }
  });

  const visited = new Array<boolean>(segments.length).fill(false);
  const loops: TracePoint[][] = [];

  for (let startIdx = 0; startIdx < segments.length; startIdx++) {
    if (visited[startIdx]) continue;
    const seg = segments[startIdx]!;
    visited[startIdx] = true;
    const startKey = pointKey(seg.a);
    const loop: TracePoint[] = [seg.a];
    let currentPoint = seg.b;
    let guard = 0;
    const guardMax = segments.length * 2 + 8;
    for (;;) {
      loop.push(currentPoint);
      if (pointKey(currentPoint) === startKey) break;
      const candidates = adjacency.get(pointKey(currentPoint)) ?? [];
      let nextIdx = -1;
      for (const c of candidates) {
        if (!visited[c]) {
          nextIdx = c;
          break;
        }
      }
      if (nextIdx === -1) break; // open contour (shouldn't happen on a padded, closed mask)
      visited[nextIdx] = true;
      const nextSeg = segments[nextIdx]!;
      currentPoint = pointKey(nextSeg.a) === pointKey(currentPoint) ? nextSeg.b : nextSeg.a;
      guard++;
      if (guard > guardMax) break;
    }
    if (loop.length >= 4) loops.push(loop.slice(0, -1)); // drop the duplicated closing point
  }
  return loops;
}

export function marchingSquaresContours(mask: Uint8Array, w: number, h: number): TracePoint[][] {
  const segments = buildSegments(mask, w, h);
  return chainSegments(segments);
}

// ---------------------------------------------------------------------------
// Geometry helpers (shoelace area, centroid, RDP, convex hull, self-intersection)
// ---------------------------------------------------------------------------

export function shoelaceArea(poly: readonly TracePoint[]): number {
  let sum = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i]!;
    const [x2, y2] = poly[(i + 1) % n]!;
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

export function averageCentroid(poly: readonly TracePoint[]): TracePoint {
  let sx = 0;
  let sy = 0;
  for (const [x, y] of poly) {
    sx += x;
    sy += y;
  }
  const n = Math.max(1, poly.length);
  return [sx / n, sy / n];
}

function perpendicularDistance(p: TracePoint, a: TracePoint, b: TracePoint): number {
  const [px, py] = p;
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const cross = Math.abs((px - ax) * dy - (py - ay) * dx);
  return cross / Math.sqrt(lenSq);
}

function rdpRange(pts: readonly TracePoint[], first: number, last: number, eps: number): TracePoint[] {
  if (last <= first + 1) return [pts[first]!, pts[last]!];
  let maxDist = -1;
  let index = -1;
  for (let i = first + 1; i < last; i++) {
    const d = perpendicularDistance(pts[i]!, pts[first]!, pts[last]!);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > eps && index !== -1) {
    const left = rdpRange(pts, first, index, eps);
    const right = rdpRange(pts, index, last, eps);
    return left.slice(0, -1).concat(right);
  }
  return [pts[first]!, pts[last]!];
}

/** RDP simplify over a CLOSED loop (first point implicitly connects back to last). */
export function rdpSimplifyClosed(poly: readonly TracePoint[], eps: number): TracePoint[] {
  if (poly.length < 3) return poly.slice();
  const closed = [...poly, poly[0]!];
  const simplified = rdpRange(closed, 0, closed.length - 1, eps);
  // drop the duplicated closing point
  if (simplified.length > 1 && pointKey(simplified[0]!) === pointKey(simplified[simplified.length - 1]!)) {
    return simplified.slice(0, -1);
  }
  return simplified;
}

/** Andrew's monotone-chain convex hull. Always returns a simple, CCW polygon (len >= 1). */
export function convexHull(points: readonly TracePoint[]): TracePoint[] {
  const pts = points
    .slice()
    .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]))
    .filter((p, i, arr) => i === 0 || pointKey(p) !== pointKey(arr[i - 1]!));
  if (pts.length <= 2) return pts;

  const cross = (o: TracePoint, a: TracePoint, b: TracePoint): number =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: TracePoint[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: TracePoint[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function segmentsIntersect(p1: TracePoint, p2: TracePoint, p3: TracePoint, p4: TracePoint): boolean {
  const d1x = p2[0] - p1[0];
  const d1y = p2[1] - p1[1];
  const d2x = p4[0] - p3[0];
  const d2y = p4[1] - p3[1];
  const denom = d1x * d2y - d1y * d2x;
  if (denom === 0) return false; // parallel/collinear — treat as non-crossing for our purposes
  const t = ((p3[0] - p1[0]) * d2y - (p3[1] - p1[1]) * d2x) / denom;
  const u = ((p3[0] - p1[0]) * d1y - (p3[1] - p1[1]) * d1x) / denom;
  const eps = 1e-9;
  return t > eps && t < 1 - eps && u > eps && u < 1 - eps;
}

export function isSimplePolygon(poly: readonly TracePoint[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a1 = poly[i]!;
    const a2 = poly[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      if (j === i) continue;
      const adjacent = j === i + 1 || (i === 0 && j === n - 1);
      if (adjacent) continue;
      const b1 = poly[j]!;
      const b2 = poly[(j + 1) % n]!;
      if (segmentsIntersect(a1, a2, b1, b2)) return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// 3+4. Simplify to target vertex band, guaranteeing a simple polygon
// ---------------------------------------------------------------------------

function simplifyToBand(contour: readonly TracePoint[]): TracePoint[] {
  let eps = RDP_BASE_EPSILON;
  let simplified = rdpSimplifyClosed(contour, eps);
  let guard = 0;
  while (simplified.length > TARGET_MAX_VERTICES && guard < 24) {
    eps *= 1.35;
    simplified = rdpSimplifyClosed(contour, eps);
    guard++;
  }
  if (simplified.length < MIN_VERTICES) {
    simplified = convexHull(contour);
  }
  if (!isSimplePolygon(simplified)) {
    simplified = convexHull(simplified.length >= 3 ? simplified : contour);
  }
  if (simplified.length < MIN_VERTICES) {
    // last-resort: the hull itself degenerated (near-collinear points) — hull the raw contour instead.
    simplified = convexHull(contour);
  }
  return simplified;
}

// ---------------------------------------------------------------------------
// 5. Footprint normalization
// ---------------------------------------------------------------------------

function normalizeFootprint(poly: readonly TracePoint[], footprint: number): TracePoint[] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const w = Math.max(1e-6, maxX - minX);
  const h = Math.max(1e-6, maxY - minY);
  const scale = footprint / Math.max(w, h);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return poly.map(([x, y]): TracePoint => [(x - cx) * scale, (y - cy) * scale]);
}

// ---------------------------------------------------------------------------
// Fallback (a drawing must never hard-fail tracing)
// ---------------------------------------------------------------------------

function fallbackResult(strokeCount: number): TraceResult {
  const s = FOOTPRINT / 4;
  return {
    vertices: [
      [-s, -s],
      [s, -s],
      [s, s],
      [-s, s],
    ],
    mass: MASS_MIN,
    reach: REACH_MIN,
    stamina: staminaFromStrokes(strokeCount),
    area: 0,
  };
}

function staminaFromStrokes(strokeCount: number): number {
  const clamped = clamp(strokeCount, STAMINA_STROKE_MIN, STAMINA_STROKE_MAX);
  const range = STAMINA_STROKE_MAX - STAMINA_STROKE_MIN;
  const frac = range === 0 ? 0 : (clamped - STAMINA_STROKE_MIN) / range;
  return STAMINA_MIN + (STAMINA_MAX - STAMINA_MIN) * frac;
}

// ---------------------------------------------------------------------------
// Main pipeline
// ---------------------------------------------------------------------------

/**
 * Traces a 1-bit w x h mask (row-major, values 0/1) into a physics-ready
 * polygon plus derived stats. Pure and total: always returns a valid,
 * non-self-intersecting polygon with >= 3 vertices.
 */
export function traceToVertices(bitmap: Uint8Array, w: number, h: number, strokeCount: number): TraceResult {
  if (w < 3 || h < 3 || bitmap.length < w * h) return fallbackResult(strokeCount);

  const pad = MORPH_RADIUS + 2;
  const pw = w + pad * 2;
  const ph = h + pad * 2;
  const padded = new Uint8Array(pw * ph);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      padded[(y + pad) * pw + (x + pad)] = bitmap[y * w + x]! !== 0 ? 1 : 0;
    }
  }

  const closed = morphologicalClose(padded, pw, ph, MORPH_RADIUS);
  const rawContours = marchingSquaresContours(closed, pw, ph);
  if (rawContours.length === 0) return fallbackResult(strokeCount);

  const minArea = MIN_CONTOUR_AREA_FRACTION * w * h;
  let best: TracePoint[] | undefined;
  let bestArea = -Infinity;
  for (const c of rawContours) {
    const area = Math.abs(shoelaceArea(c));
    if (area < minArea) continue;
    if (area > bestArea) {
      bestArea = area;
      best = c;
    }
  }
  if (!best) {
    // nothing cleared the noise threshold — fall back to the single largest contour anyway
    // so a faint-but-real scribble still produces a body, per the "never hard-fail" mandate.
    for (const c of rawContours) {
      const area = Math.abs(shoelaceArea(c));
      if (area > bestArea) {
        bestArea = area;
        best = c;
      }
    }
  }
  if (!best) return fallbackResult(strokeCount);

  // shift back from padded space to original mask space
  const contourInMaskSpace: TracePoint[] = best.map(([x, y]): TracePoint => [x - pad, y - pad]);

  const simplified = simplifyToBand(contourInMaskSpace);

  const rawArea = Math.abs(shoelaceArea(simplified));
  const areaNormalized = clamp(rawArea / (w * h), 0, 1);
  const mass = MASS_MIN + (MASS_MAX - MASS_MIN) * areaNormalized;

  const centroid = averageCentroid(simplified);
  let maxDist = 0;
  for (const v of simplified) {
    const d = Math.hypot(v[0] - centroid[0], v[1] - centroid[1]);
    if (d > maxDist) maxDist = d;
  }
  const halfDiag = Math.hypot(w / 2, h / 2);
  const reachNormalized = clamp(halfDiag === 0 ? 0 : maxDist / halfDiag, 0, 1);
  const reach = REACH_MIN + (REACH_MAX - REACH_MIN) * reachNormalized;

  const vertices = normalizeFootprint(simplified, FOOTPRINT);

  return {
    vertices,
    mass,
    reach,
    stamina: staminaFromStrokes(strokeCount),
    area: areaNormalized,
  };
}
