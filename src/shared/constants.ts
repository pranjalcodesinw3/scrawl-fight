/**
 * SCRAWL BRAWL — shared gameplay constants. CONTRACT FILE (spec §3, §5, §6, §7).
 * Server and client both import from here; change here or nowhere.
 */

// ---------------------------------------------------------------------------
// Drawing capture (spec §3)
// ---------------------------------------------------------------------------

/** Logical drawing-surface size the client captures pointer strokes on. */
export const CANVAS_LOGICAL_SIZE = 200;
/** Fixed freehand brush width in logical px (spec §3 — reliable self-closing). */
export const STROKE_WIDTH = 6;
/** Max strokes per submission (spec §3 budget). */
export const MAX_STROKES = 40;
/** Max points per stroke (spec §3 budget). */
export const MAX_POINTS_PER_STROKE = 300;
/** Pointer sample throttle, ms (spec §3: ~30ms). */
export const POINTER_SAMPLE_MS = 30;

/** Offscreen raster mask size sent alongside vector strokes (spec §3, §4). */
export const RASTER_SIZE = 128;
/** alpha threshold used when the client rasterizes strokes to the 1-bit mask. */
export const RASTER_ALPHA_THRESHOLD = 0.5;

// ---------------------------------------------------------------------------
// Tracing pipeline (spec §4) — tunables for src/shared/trace.ts
// ---------------------------------------------------------------------------

/** Morphological close: dilate/erode radius in mask px. */
export const MORPH_RADIUS = 4;
/** Contours below this fraction of canvas area are discarded as noise. */
export const MIN_CONTOUR_AREA_FRACTION = 0.02;
/** Base Ramer-Douglas-Peucker epsilon at 128-scale mask px. */
export const RDP_BASE_EPSILON = 2;
/** Target simplified vertex-count band (spec §4.3). */
export const TARGET_MIN_VERTICES = 12;
export const TARGET_MAX_VERTICES = 40;
/** Absolute floor — a polygon needs at least a triangle. */
export const MIN_VERTICES = 3;
/** Uniform world-unit bounding-box footprint every traced body is rescaled into (spec §4.5). */
export const FOOTPRINT = 80;

// ---------------------------------------------------------------------------
// Stat derivation (spec §5)
// ---------------------------------------------------------------------------

export const MASS_MIN = 4;
export const MASS_MAX = 20;

export const REACH_MIN = 26;
export const REACH_MAX = 64;

export const STAMINA_MIN = 40;
export const STAMINA_MAX = 160;
/** stroke-count band mapped onto the stamina pool; matches MAX_STROKES ceiling. */
export const STAMINA_STROKE_MIN = 1;
export const STAMINA_STROKE_MAX = MAX_STROKES;

/** Detail bonus: +1% crit chance per 5 strokes, capped (spec §5). */
export const CRIT_PER_STROKES = 5;
export const CRIT_STEP = 0.01;
export const CRIT_CAP = 0.2;

// ---------------------------------------------------------------------------
// Sumo ring fight sim (spec §6) — headless server-side matter-js
// ---------------------------------------------------------------------------

/** Ring radius, world units. A fighter is "out" once its centroid clears this. */
export const RING_RADIUS = 200;
/** Fighters spawn this far from ring center along the arena's long axis. */
export const SPAWN_OFFSET = 110;
/** Fixed physics timestep, matches matter-js native 60fps convention. */
export const FIGHT_FIXED_DT_MS = 1000 / 60;
/** Hard sim cap — spec §6 win condition falls back to a timeout decision here. */
export const MAX_FIGHT_MS = 20_000;
/** Trajectory recording rate — 20Hz, matches the replay codec quantization. */
export const FIGHT_REPLAY_TICK_MS = 50;
export const MAX_FIGHT_FRAMES = Math.ceil(MAX_FIGHT_MS / FIGHT_REPLAY_TICK_MS) + 4;
/** Packed-replay size budget for a 2-body sumo match (far smaller than a raid replay). */
export const MAX_FIGHT_REPLAY_BYTES = 16 * 1024;
/** Anti-teleport style ceiling reused by the fight-replay self-test. */
export const MAX_FIGHT_STEP_WU = 60;

export const PUSH_FORCE_BASE = 0.24;
export const APPROACH_FORCE_BASE = 0.09;
/** Fighters within reach*this multiplier apply full push force (else approach only). */
export const ATTACK_RANGE_MULTIPLIER = 1.15;
export const STAMINA_DRAIN_PER_TICK = 0.35;
export const STAMINA_REGEN_PER_TICK = 0.05;
export const STAMINA_TIRED_FLOOR = 0.4;
/** Instantaneous crit-burst impulse, applied as a velocity kick toward the opponent. */
export const CRIT_IMPULSE = 5.5;
/** fighter body ids in fight replay frames — fixed convention, see brawlSim.ts header. */
export const FIGHTER_A_ID = 0;
export const FIGHTER_B_ID = 1;

// ---------------------------------------------------------------------------
// Bracket (spec §7)
// ---------------------------------------------------------------------------

/**
 * Nightly bracket pulls at most this many active fighters (rounded up to a
 * power of two). Capped at 16 (max 8 first-round rows) so the bracket view
 * fits the mobile viewport with zero scrolling, one round per screen.
 */
export const MAX_BRACKET_FIGHTERS = 16;
export const MIN_BRACKET_FIGHTERS = 2;
/** Ring-out under this duration reads as a decisive win in the auto-comment template. */
export const DECISIVE_RINGOUT_MS = 9_000;

// ---------------------------------------------------------------------------
// Moderation (spec §8)
// ---------------------------------------------------------------------------

/** Reject near-solid-fill canvases — almost certainly not a drawing. */
export const MAX_FILL_RATIO = 0.9;
/** Reject bounding-box-degenerate submissions (near-zero ink area), in mask px^2. */
export const MIN_INK_BBOX_AREA = 16;
export const MIN_INK_PIXELS = 24;
/** Generous ceiling for a worst-case (40 strokes x 300 pts) JSON payload + the packed mask. */
export const MAX_DRAW_PAYLOAD_BYTES = 256 * 1024;

// ---------------------------------------------------------------------------
// Redis TTLs (spec §9)
// ---------------------------------------------------------------------------

export const SUBMISSION_TTL_S = 48 * 3600;
export const FIGHT_REPLAY_TTL_S = 30 * 24 * 3600;
export const BRACKET_TTL_S = 30 * 24 * 3600;
