/**
 * Scroll Fighter (scrawl-fight) reward math: stars, ink points, daily missions.
 */

export type ScrawlMissionId = "ink" | "spar" | "grudge" | "bracket";

export interface ScrawlMission {
  id: ScrawlMissionId;
  label: string;
  blurb: string;
}

export const SCRAWL_MISSIONS: readonly ScrawlMission[] = [
  { id: "ink", label: "INK UP", blurb: "Submit tonight's fighter" },
  { id: "spar", label: "SPAR CHAMP", blurb: "Fight the defending champion" },
  { id: "grudge", label: "GRUDGE", blurb: "Challenge a real username" },
  { id: "bracket", label: "BRACKET NIGHT", blurb: "Watch the nightly tree" },
] as const;

export function fightStars(opts: { won: boolean; margin?: string; durationMs?: number }): number {
  if (!opts.won) return opts.durationMs && opts.durationMs > 2500 ? 1 : 0;
  if (opts.margin === "ringout" && (opts.durationMs ?? 9999) < 2000) return 3;
  if (opts.margin === "ringout") return 2;
  return 2;
}

export function fightPoints(opts: { won: boolean; stars: number; margin?: string }): number {
  const base = opts.won ? 300 : 80;
  const starBonus = opts.stars * 60;
  const style = opts.margin === "ringout" ? 40 : 15;
  return base + starBonus + style;
}

export function starGlyphs(stars: number): string {
  const s = Math.max(0, Math.min(3, Math.round(stars)));
  return "★".repeat(s) + "☆".repeat(3 - s);
}

const MISSION_KEY = "scrawl:missionsToday";

function dayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export type MissionProgress = Record<ScrawlMissionId, boolean>;

type Kv = { getItem(k: string): string | null; setItem(k: string, v: string): void };

function storage(): Kv | null {
  try {
    const g = globalThis as unknown as { localStorage?: Kv };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadMissionProgress(): MissionProgress {
  const empty: MissionProgress = { ink: false, spar: false, grudge: false, bracket: false };
  try {
    const raw = storage()?.getItem(MISSION_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as { day?: string; done?: Partial<MissionProgress> };
    if (parsed.day !== dayKey()) return empty;
    return { ...empty, ...(parsed.done ?? {}) };
  } catch {
    return empty;
  }
}

export function markMission(id: ScrawlMissionId): MissionProgress {
  const cur = loadMissionProgress();
  cur[id] = true;
  try {
    storage()?.setItem(MISSION_KEY, JSON.stringify({ day: dayKey(), done: cur }));
  } catch {
    /* ignore */
  }
  return cur;
}
