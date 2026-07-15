/**
 * SCRAWL BRAWL — viral comedy hooks: underdog posters, persona titles,
 * bracket drama badges, trash talk. Pure helpers + localStorage; no server
 * contract changes.
 */
import type { BracketMatch, Fighter } from "../../shared/types";

// ---------- Persona titles (draw celebration) ----------

const PERSONA_KEY = "scrawl-brawl:persona-titles";

/** Funny fighter titles from stroke count + mass (area proxy). */
export function generatePersonaTitle(strokeCount: number, mass: number): string {
  const strokes = Math.max(0, Math.floor(strokeCount));
  const m = Number.isFinite(mass) ? mass : 1;

  if (strokes <= 1) return "ONE-STROKE WONDER";
  if (strokes === 2) return "TWO-STROKE MENACE";
  if (strokes === 3) return "THREE-LINE TERROR";
  if (strokes <= 5 && m < 1.2) return "SIR SCRIBBLES";
  if (strokes <= 6 && m < 1.5) return "THE BLOB EMPEROR";
  if (strokes <= 8 && m >= 2.5) return "INK BEHEMOTH";
  if (strokes <= 8) return "SCRIBBLE KNIGHT";
  if (strokes <= 12 && m >= 3) return "MASTERPIECE BRUTE";
  if (strokes <= 12) return "DETAIL DEMON";
  if (strokes <= 18 && m < 1.4) return "FANCY BLOP";
  if (strokes <= 18) return "STROKE OVERLORD";
  if (m >= 3.5) return "DRAGON OF THE DOODLE";
  if (m < 1.1) return "TINY TITAN";
  return "INK GLADIATOR";
}

export function savePersonaTitle(drawingId: string, title: string): void {
  if (!drawingId || !title) return;
  try {
    const map = loadPersonaMap();
    map[drawingId] = title;
    localStorage.setItem(PERSONA_KEY, JSON.stringify(map));
  } catch (err) {
    console.error("[viral] savePersonaTitle failed:", err);
  }
}

export function loadPersonaTitle(drawingId: string | undefined): string | null {
  if (!drawingId) return null;
  try {
    return loadPersonaMap()[drawingId] ?? null;
  } catch {
    return null;
  }
}

function loadPersonaMap(): Record<string, string> {
  const raw = localStorage.getItem(PERSONA_KEY);
  if (!raw) return {};
  const parsed = JSON.parse(raw) as Record<string, string>;
  return parsed && typeof parsed === "object" ? parsed : {};
}

// ---------- Upset / poster copy ----------

export type PosterInput = {
  winner: Fighter;
  loser: Fighter;
  winnerNick?: string;
  loserNick?: string;
};

export function isUpset(winner: Fighter, loser: Fighter): boolean {
  const wm = winner.stats?.mass ?? 0;
  const lm = loser.stats?.mass ?? 0;
  // Lower mass body-checks higher mass = comedy gold.
  return wm > 0 && lm > 0 && wm < lm * 0.92;
}

export function posterStamp(winner: Fighter, loser: Fighter): "UPSET!" | "WINS" {
  return isUpset(winner, loser) ? "UPSET!" : "WINS";
}

/** Short ink-safe subtitle for the poster panel (glyphs: A-Z 0-9 . , ! ? ' - :). */
export function posterSubtitle(winner: Fighter, loser: Fighter): string {
  const wStrokes = winner.strokeCount ?? 0;
  const lStrokes = loser.strokeCount ?? 0;
  if (isUpset(winner, loser)) {
    if (wStrokes <= 5 && lStrokes >= 10) return "blob dethrones dragon";
    if (wStrokes < lStrokes) return "scribble topples masterpiece";
    return "underdog spills the ink";
  }
  if (wStrokes >= 12) return "detail demon reigns";
  if (wStrokes <= 3) return "minimalism is murder";
  return "ink is law";
}

/** Reddit-ready share text (full prose; clipboard, not ink glyphs). */
export function buildPosterCopy(input: PosterInput): string {
  const w = input.winner;
  const l = input.loser;
  const wName = (input.winnerNick ?? w.nickname ?? "blob").trim() || "blob";
  const lName = (input.loserNick ?? l.nickname ?? "rival").trim() || "rival";
  const wStrokes = w.strokeCount ?? 0;
  const lStrokes = l.strokeCount ?? 0;
  const upset = isUpset(w, l);

  if (upset) {
    return (
      `SCRAWL BRAWL UPSET: ${wName} just body-checked ${lName}. ` +
      `my ${wStrokes || "scribbly"}-stroke blob took down a ${lStrokes || "fancy"}-stroke masterpiece. Ink is law.`
    );
  }
  return (
    `SCRAWL BRAWL: ${wName} WINS. ` +
    `${wStrokes || "?"}-stroke ink over ${lName} (${lStrokes || "?"} strokes). The doodle decided.`
  );
}

/** Entry brag when the player just submitted (no fight result yet). */
export function buildEntryCopy(fighter: Fighter): string {
  const name = (fighter.nickname ?? "blob").trim() || "blob";
  const strokes = fighter.strokeCount ?? 0;
  const mass = Number.isFinite(fighter.stats?.mass) ? fighter.stats.mass.toFixed(1) : "?";
  return (
    `SCRAWL BRAWL: I just inked ${name} (${strokes} stroke${strokes === 1 ? "" : "s"}, mass ${mass}). ` +
    `Entered tonight's bracket. Draw uglier. Win prettier.`
  );
}

/**
 * Prefer feed comment post; clipboard is fallback only (Wreckage / Siege pattern).
 * `shareFn` should call POST /api/share.
 */
export async function shareToFeedOrClipboard(
  text: string,
  shareFn: (text: string) => Promise<{ ok: boolean; commentId?: string }>
): Promise<"posted" | "copied" | "failed"> {
  try {
    const res = await shareFn(text);
    if (res?.ok && res.commentId) {
      try {
        void import("@devvit/web/client").then((mod) => {
          const toast = (mod as { showToast?: (t: string) => void }).showToast;
          if (toast) toast("Posted to comments.");
        });
      } catch {
        /* offline / non-devvit */
      }
      return "posted";
    }
  } catch (err) {
    console.error("[viral] shareToFeed failed, clipboard fallback:", err);
  }
  const ok = await copyPosterText(text);
  if (ok) {
    try {
      void import("@devvit/web/client").then((mod) => {
        const toast = (mod as { showToast?: (t: string) => void }).showToast;
        if (toast) toast("Copied. Paste it in a comment.");
      });
    } catch {
      /* offline / non-devvit */
    }
    return "copied";
  }
  return "failed";
}

// ---------- Bracket drama badges ----------

export type DramaBadge = "GRUDGE" | "FINAL" | "UPSET PATH" | "BYE";

/**
 * Badges for a match row. final round, bye, mass disparity, or two winners clashing.
 */
export function dramaBadges(
  match: BracketMatch,
  fighters: Record<string, Fighter>,
  roundIndex: number,
  totalRounds: number
): DramaBadge[] {
  const badges: DramaBadge[] = [];
  if (match.bye) {
    badges.push("BYE");
    return badges;
  }
  if (totalRounds > 0 && roundIndex === totalRounds - 1) {
    badges.push("FINAL");
  }
  const a = fighters[match.fighterA ?? ""];
  const b = fighters[match.fighterB ?? ""];
  if (a && b) {
    const massA = a.stats.mass;
    const massB = b.stats.mass;
    const heavy = Math.max(massA, massB);
    const light = Math.min(massA, massB);
    if (heavy > 0 && light / heavy < 0.72) {
      badges.push("UPSET PATH");
    }
    // Two survivors with prior wins = grudge energy.
    if ((a.wins ?? 0) >= 1 && (b.wins ?? 0) >= 1) {
      badges.push("GRUDGE");
    }
  }
  // Resolved upset gets GRUDGE flavor via stamp; keep list unique.
  return [...new Set(badges)];
}

// ---------- Home trash talk ----------

export const TRASH_TALK: readonly string[] = [
  "Tonight the ink decides.",
  "Your dragon fears the blob.",
  "Badly drawn. Highly illegal.",
  "Scribbles eat masterpieces.",
  "One stroke. Infinite chaos.",
  "Draw ugly. Win pretty.",
  "Mass is a suggestion.",
  "The ring respects no art school.",
  "Blob era. Dragon tears.",
  "Ink is law. Shapes are optional.",
];

export function trashTalkLine(index: number): string {
  const i = ((index % TRASH_TALK.length) + TRASH_TALK.length) % TRASH_TALK.length;
  return TRASH_TALK[i]!;
}

/** Async clipboard + optional toast. Graceful offline / denied. */
export async function copyPosterText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) {
    console.error("[viral] clipboard write failed:", err);
  }
  // Fallback: ephemeral textarea.
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (err) {
    console.error("[viral] execCommand copy failed:", err);
    return false;
  }
}
