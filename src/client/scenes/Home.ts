/**
 * SCRAWL BRAWL — Home: champion banner, roster size, trash talk, and the two
 * ways in: draw tonight's fighter, or watch the latest bracket. Hook copy
 * pivots on whether a champ exists; last scrawl ink preview keeps the doodle present.
 */
import * as Phaser from "phaser";
import type { Fighter } from "../../shared/types";
import { COLORS } from "../lib/palette";
import { inkText } from "../lib/inkFont";
import { fighterSilhouette, fighterSilhouetteFrom, loadLastFighter } from "../lib/fighterInk";
import { addArtLogo, addInkFlourishes, addPaperBg } from "../lib/textures";
import { loadPersonaTitle, trashTalkLine } from "../lib/viral";
import type { DrawData } from "./Draw";
import { api } from "../lib/net";
import type { GrudgeData } from "./Grudge";
import { SCRAWL_MISSIONS, loadMissionProgress, markMission } from "../../shared/rewards";

export type HomeData = {
  username: string | null;
  hasSubmittedToday: boolean;
  rosterSize: number;
  champion?: Fighter;
  latestBracketDate?: string;
};

function inkButton(
  scene: Phaser.Scene,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  enabled: boolean,
  onTap: () => void
): Phaser.GameObjects.Container {
  const container = scene.add.container(x, y);
  const bg = scene.add.rectangle(0, 0, w, h, enabled ? COLORS.ink : COLORS.paperShadow, enabled ? 1 : 0.6);
  bg.setStrokeStyle(3, COLORS.ink, 1);
  container.add(bg);
  const text = inkText(scene, -w / 2 + 14, -3, label, { size: 6, color: enabled ? COLORS.paper : COLORS.inkSoft });
  container.add(text);
  if (enabled) {
    bg.setInteractive({ useHandCursor: true });
    bg.on("pointerdown", onTap);
  }
  return container;
}

/** Soft continuous breathe so the primary draw CTA never sits dead on paper. */
function pulsePrimaryCta(scene: Phaser.Scene, target: Phaser.GameObjects.Container): void {
  scene.tweens.add({
    targets: target,
    scaleX: 1.045,
    scaleY: 1.045,
    duration: 920,
    yoyo: true,
    repeat: -1,
    ease: "Sine.easeInOut",
  });
}

export class Home extends Phaser.Scene {
  private trashIndex = Math.floor(Math.random() * 10);
  private trashLabel: Phaser.GameObjects.Container | undefined;

  constructor() {
    super("Home");
  }

  create(data: HomeData): void {
    addPaperBg(this);
    addInkFlourishes(this);

    const cx = this.scale.width / 2;
    // Logo stamp in the header; fall back to title-only if art failed to load.
    const logoSize = addArtLogo(this, cx, 48, 78);
    const titleY = logoSize > 0 ? 100 : 72;
    const hookY = logoSize > 0 ? 136 : 112;

    inkText(this, cx, titleY, "SCROLL FIGHTER", { size: 8, color: COLORS.ink, align: "center" });

    // One-line product hook (always readable above the CTA stack).
    inkText(this, cx, hookY, "INK BECOMES A FIGHTER", {
      size: 4.5,
      color: data.champion ? COLORS.blood : COLORS.inkSoft,
      align: "center",
    });

    // Rotating trash talk one-liners (viral CTA energy).
    const trashY = hookY + 28;
    this.renderTrashTalk(cx, trashY);
    this.time.addEvent({
      delay: 2800,
      loop: true,
      callback: () => {
        this.trashIndex += 1;
        this.renderTrashTalk(cx, trashY);
      },
    });

    const champ = data.champion;
    const bannerY = logoSize > 0 ? 240 : 220;
    this.add.rectangle(cx, bannerY, 340, 100, COLORS.paperShadow, 0.9).setStrokeStyle(2, COLORS.chalk);
    if (champ) {
      // Champ ink silhouette left of the nameplate with a soft crown pulse.
      const champInk = fighterSilhouetteFrom(this, champ, cx - 120, bannerY, {
        size: 56,
        winner: true,
        winnerColor: COLORS.gold,
        fill: COLORS.ink,
      });
      this.tweens.add({
        targets: champInk,
        scaleX: 1.07,
        scaleY: 1.07,
        duration: 700,
        yoyo: true,
        repeat: 2,
        ease: "Sine.easeInOut",
      });
      inkText(this, cx + 30, bannerY - 28, "DEFENDING CHAMPION", {
        size: 4.5,
        color: COLORS.blood,
        align: "center",
      });
      inkText(this, cx + 30, bannerY + 2, champ.nickname.slice(0, 18), {
        size: 5.5,
        color: COLORS.ink,
        align: "center",
      });
      inkText(this, cx + 30, bannerY + 28, `${champ.wins}-${champ.losses}`, {
        size: 5,
        color: COLORS.inkSoft,
        align: "center",
      });
    } else {
      inkText(this, cx, bannerY, "NO CHAMPION YET - BE THE FIRST", {
        size: 5,
        color: COLORS.inkSoft,
        align: "center",
      });
    }

    // Last fighter mini preview (client-side snap after a successful draw).
    const last = loadLastFighter();
    const lastBase = logoSize > 0 ? 340 : 320;
    // Undrawn: no local scrawl and still allowed to submit tonight.
    const undrawn = !last && !data.hasSubmittedToday;

    if (last) {
      const lastY = lastBase;
      this.add
        .rectangle(cx, lastY, 340, 64, COLORS.paperShadow, 0.55)
        .setStrokeStyle(1.5, COLORS.chalk, 0.6);
      fighterSilhouette(this, last.vertices, cx - 120, lastY, {
        size: 40,
        fill: COLORS.ink,
        stroke: COLORS.blood,
        strokeWidth: 2,
      });
      inkText(this, cx + 20, lastY - 14, "YOUR LAST SCRAWL", {
        size: 4,
        color: COLORS.inkSoft,
        align: "center",
      });
      const persona = loadPersonaTitle(last.drawingId);
      inkText(this, cx + 20, lastY + 8, (persona ?? last.nickname).slice(0, 18), {
        size: 5,
        color: COLORS.ink,
        align: "center",
      });
    }

    const rosterY = last ? lastBase + 60 : lastBase;
    inkText(this, cx, rosterY, `${data.rosterSize} SCRAWLS READY FOR TONIGHT`, {
      size: 5,
      color: COLORS.inkSoft,
      align: "center",
    });

    let drawY = last ? lastBase + 130 : lastBase + 100;

    if (undrawn) {
      // Big empty-state CTA: first-time players get one loud path in.
      const emptyY = rosterY + 90;
      this.add
        .rectangle(cx, emptyY, 340, 148, COLORS.paperShadow, 0.95)
        .setStrokeStyle(3, COLORS.ink, 1);
      // Dashed ink feel via inner chalk frame.
      this.add
        .rectangle(cx, emptyY, 318, 126, COLORS.paper, 0.35)
        .setStrokeStyle(1.5, COLORS.chalk, 0.7);

      inkText(this, cx, emptyY - 44, "NO SCRAWL YET", {
        size: 4.5,
        color: COLORS.inkSoft,
        align: "center",
      });
      inkText(this, cx, emptyY - 14, "DRAW YOUR FIRST CHAMPION", {
        size: 6.5,
        color: COLORS.ink,
        align: "center",
      });

      const firstCta = inkButton(this, cx, emptyY + 36, 280, 52, "DRAW NOW", true, () => {
        const drawData: DrawData = {
          username: data.username,
          ...(data.champion ? { champion: data.champion } : {}),
        };
        this.scene.start("Draw", drawData);
      });
      pulsePrimaryCta(this, firstCta);
      drawY = emptyY + 110;
    } else {
      const drawLabel = data.hasSubmittedToday ? "ALREADY BRAWLING TONIGHT" : "DRAW YOUR FIGHTER";
      const drawBtn = inkButton(this, cx, drawY, 300, 56, drawLabel, !data.hasSubmittedToday, () => {
        const drawData: DrawData = {
          username: data.username,
          ...(data.champion ? { champion: data.champion } : {}),
        };
        this.scene.start("Draw", drawData);
      });
      if (!data.hasSubmittedToday) {
        pulsePrimaryCta(this, drawBtn);
      }
    }

    const hasBracket = !!data.latestBracketDate;
    inkButton(this, cx, drawY + 80, 300, 56, hasBracket ? "VIEW LATEST BRACKET" : "NO BRACKET YET", hasBracket, () => {
      markMission("bracket");
      this.scene.start("Bracket", { date: data.latestBracketDate ?? "latest" });
    });

    // Exhibition grudge: live spar a friend's latest ink (magic multiplayer)
    inkButton(this, cx, drawY + 152, 300, 48, "GRUDGE MATCH (U/FRIEND)", true, () => {
      void this.startGrudge(data);
    });

    // Today's levels strip
    const missions = loadMissionProgress();
    if (data.hasSubmittedToday) missions.ink = true;
    let mx = 24;
    const missionY = drawY + 210;
    inkText(this, cx, missionY - 18, "TODAY'S LEVELS", {
      size: 4,
      color: COLORS.inkSoft,
      align: "center",
    });
    for (const m of SCRAWL_MISSIONS) {
      const done = missions[m.id];
      const t = inkText(this, mx, missionY, `${done ? "✓" : "○"} ${m.label}`, {
        size: 3.5,
        color: done ? COLORS.blood : COLORS.inkSoft,
        align: "left",
      });
      mx += Math.max(70, (t as unknown as { width?: number }).width ?? 72);
      if (mx > this.scale.width - 20) break;
    }

    inkText(this, cx, this.scale.height - 30, "1-BIT INK ONLY - NO TEXT TOOL - ONE SCRAWL A DAY", {
      size: 4,
      color: COLORS.inkSoft,
      align: "center",
    });
  }

  private async startGrudge(home: HomeData): Promise<void> {
    const raw =
      typeof window !== "undefined"
        ? window.prompt("Grudge match — enter their Reddit username (no u/)")
        : null;
    const target = (raw ?? "").trim().replace(/^u\//i, "");
    if (!target || !/^[A-Za-z0-9_-]{2,32}$/.test(target)) return;
    try {
      const res = await api.grudge(target);
      if (!res.ok) {
        console.error("[Home] grudge failed:", (res as { reason?: string }).reason);
        return;
      }
      const data: GrudgeData = { me: res.me, them: res.them, home };
      this.scene.start("Grudge", data);
    } catch (err) {
      console.error("[Home] grudge error:", err);
    }
  }

  private renderTrashTalk(cx: number, y: number): void {
    this.trashLabel?.destroy();
    // Glyph set is A-Z only for letters; strip unsupported punctuation carefully.
    const raw = trashTalkLine(this.trashIndex).toUpperCase();
    const safe = raw.replace(/[^A-Z0-9 .,'!?\-:]/g, "");
    this.trashLabel = inkText(this, cx, y, safe.slice(0, 34), {
      size: 4,
      color: COLORS.gold,
      align: "center",
    });
    this.trashLabel.setAlpha(0);
    this.tweens.add({ targets: this.trashLabel, alpha: 1, duration: 220 });
  }
}
