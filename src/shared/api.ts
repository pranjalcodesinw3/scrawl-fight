/**
 * SCRAWL BRAWL — client<->server envelopes (spec §10). CONTRACT FILE: both
 * sides import from here; request/response bodies must match exactly.
 */
import type { Bracket, DrawSubmission, Fighter, FightReplay, InitResponse } from "./types";

export type ApiError = { ok: false; reason: string };

// GET /api/init
export type InitApiResponse = InitResponse;

// POST /api/draw
export type DrawRequest = DrawSubmission;
export type DrawApiResponse = { ok: true; drawingId: string; fighter: Fighter; pendingReview: boolean } | ApiError;

// GET /api/fighter/:drawingId
export type FighterApiResponse = { ok: true; fighter: Fighter } | ApiError;

// GET /api/bracket/:date
export type BracketApiResponse = { ok: true; bracket: Bracket; fighters: Record<string, Fighter> } | ApiError;

// GET /api/replay/:matchId
export type ReplayApiResponse =
  | { ok: true; replay: FightReplay; fighterA: Fighter; fighterB: Fighter }
  | ApiError;

// GET /api/latest-bracket-date
export type LatestBracketApiResponse = { ok: true; date: string | null } | ApiError;

// POST /api/share — post fight poster / entry brag as a feed comment
export type ShareRequest = { text: string };
export type ShareApiResponse = { ok: true; commentId: string } | ApiError;

export function isApiError(x: { ok: boolean }): x is ApiError {
  return x.ok === false;
}
