/**
 * SCRAWL BRAWL — shared domain types. CONTRACT FILE: server and client both
 * import from here; neither side may redefine these shapes.
 * Spec: specs/SCRAWL-BRAWL-SPEC.md
 */

// ---------- Drawing capture (spec §3) ----------

/** A single captured point, int16-quantized 0..CANVAS_LOGICAL_SIZE. */
export type StrokePoint = [x: number, y: number];
export type Stroke = StrokePoint[];

export interface DrawSubmission {
  /** vector strokes as captured client-side; used for the detail bonus (spec §5). */
  strokes: Stroke[];
  /** base64 packed 1-bit RASTER_SIZE x RASTER_SIZE mask (row-major, 1 bit/px, MSB-first). */
  mask: string;
}

// ---------- Fighter (spec §4, §5, §9) ----------

/** local-space polygon vertex, world units, centered near the origin. */
export type Vertex = [x: number, y: number];

export interface FighterStats {
  mass: number;
  reach: number;
  staminaCap: number;
  /** additive push-crit chance in [0, CRIT_CAP]. */
  critChance: number;
}

export interface Fighter {
  drawingId: string;
  userId: string;
  nickname: string;
  vertices: Vertex[];
  stats: FighterStats;
  strokeCount: number;
  wins: number;
  losses: number;
  createdAt: number;
}

// ---------- Fight replay (spec §6) ----------

/**
 * Column-packed trajectory stream, structurally identical to SIEGE's replay
 * codec contract (see shared/replayCodec.ts): base64-encoded Int16Array
 * buffers of equal logical layout.
 * Quantization: x,y = wu*10 (0.1 world-unit); angle = rad*100; ticks = ms/FIGHT_REPLAY_TICK_MS.
 */
export interface PackedFrames {
  ids: string;
  xs: string;
  ys: string;
  as: string;
  ticks: string;
  counts: string;
}

export type FightMarginType = "ringout" | "timeout";

export interface FightResult {
  winner: string; // drawingId
  loser: string; // drawingId
  marginType: FightMarginType;
  durationMs: number;
}

export interface FightReplay {
  v: 1;
  matchId: string;
  fighterA: string; // drawingId, body id FIGHTER_A_ID
  fighterB: string; // drawingId, body id FIGHTER_B_ID
  seed: number;
  frames: PackedFrames;
  result: FightResult;
}

// ---------- Bracket (spec §7) ----------

export interface BracketMatch {
  matchId: string;
  round: number;
  slot: number;
  /** undefined fighter = bye; a bye match resolves instantly with no replay. */
  fighterA?: string;
  fighterB?: string;
  winner?: string;
  bye: boolean;
  replayId?: string;
  marginType?: FightMarginType;
  durationMs?: number;
}

export interface Bracket {
  date: string;
  seed: number;
  championEntering?: string;
  rounds: BracketMatch[][];
  champion?: string;
  resolved: boolean;
}

// ---------- Player-facing envelopes (spec §5, §10) ----------

export interface DrawResponse {
  drawingId: string;
  fighter: Fighter;
  pendingReview: boolean;
}

export interface FighterResponse {
  fighter: Fighter;
}

export interface BracketResponse {
  bracket: Bracket;
  fighters: Record<string, Fighter>;
}

export interface ReplayResponse {
  replay: FightReplay;
  fighterA: Fighter;
  fighterB: Fighter;
}

export interface InitResponse {
  username: string | null;
  hasSubmittedToday: boolean;
  champion?: Fighter;
  latestBracketDate?: string;
  rosterSize: number;
  /** Live Reddit identity when logged in. */
  crest?: import("./crest").SnooCrest;
  /** Champion owner's crest when available. */
  championCrest?: import("./crest").SnooCrest;
}
