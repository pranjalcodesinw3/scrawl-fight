/**
 * SCRAWL BRAWL — thin fetch wrappers over the spec §10 endpoints.
 */
import type {
  BracketApiResponse,
  DrawApiResponse,
  DrawRequest,
  FighterApiResponse,
  InitApiResponse,
  ReplayApiResponse,
} from "../../shared/api";

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: { accept: "application/json" } });
  return (await res.json()) as T;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json()) as T;
}

export const api = {
  init: (): Promise<InitApiResponse> => getJson<InitApiResponse>("/api/init"),
  draw: (body: DrawRequest): Promise<DrawApiResponse> => postJson<DrawApiResponse>("/api/draw", body),
  fighter: (drawingId: string): Promise<FighterApiResponse> => getJson<FighterApiResponse>(`/api/fighter/${drawingId}`),
  bracket: (date: string): Promise<BracketApiResponse> => getJson<BracketApiResponse>(`/api/bracket/${date}`),
  replay: (matchId: string): Promise<ReplayApiResponse> => getJson<ReplayApiResponse>(`/api/replay/${matchId}`),
};
