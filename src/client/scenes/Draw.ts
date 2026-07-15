/**
 * SCRAWL BRAWL — Draw: the whole capture -> submit -> trace-result loop
 * (spec §3, §4, §5). After a successful trace the fighter outline grows on
 * the paper with ink-splash fanfare so the doodle feels like a born fighter.
 */
import * as Phaser from "phaser";
import { DrawingSurface } from "../lib/canvas";
import { api } from "../lib/net";
import { isApiError } from "../../shared/api";
import type { Fighter } from "../../shared/types";
import { FOOTPRINT, MAX_STROKES } from "../../shared/constants";
import { COLORS } from "../lib/palette";
import { inkText } from "../lib/inkFont";
import { fighterSilhouette, inkSplashBurst, saveLastFighter } from "../lib/fighterInk";
import { playMiniSpar, type MiniSparHandle } from "../lib/liveFight";
import { stampThud } from "../lib/inkSfx";
import { addInkFlourishes, addPaperBg } from "../lib/textures";
import { generatePersonaTitle, savePersonaTitle } from "../lib/viral";
import type { HomeData } from "./Home";

export interface DrawData {
  username: string | null;
}

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Draw: missing #${id}`);
  return found as T;
}

export class Draw extends Phaser.Scene {
  private surface: DrawingSurface | undefined;
  private strokesText: Phaser.GameObjects.Container | undefined;
  private statusEl: HTMLElement | undefined;
  private miniSpar: MiniSparHandle | null = null;
  private clearHandler = (): void => this.surface?.clear();
  private submitHandler = (): void => void this.handleSubmit();

  constructor() {
    super("Draw");
  }

  create(): void {
    addPaperBg(this);
    addInkFlourishes(this);
    inkText(this, this.scale.width / 2, 40, "DRAW YOUR FIGHTER", { size: 8, color: COLORS.ink, align: "center" });
    inkText(this, this.scale.width / 2, 66, `INK BECOMES ITS BODY - MAX ${MAX_STROKES} STROKES`, {
      size: 4,
      color: COLORS.inkSoft,
      align: "center",
    });

    const overlay = el<HTMLDivElement>("draw-overlay");
    overlay.classList.remove("hidden");

    const canvasEl = el<HTMLCanvasElement>("draw-canvas");
    this.statusEl = el<HTMLElement>("draw-status");
    this.statusEl.textContent = "";
    this.surface = new DrawingSurface(canvasEl, () => this.refreshStrokeCount());
    this.refreshStrokeCount();

    el<HTMLButtonElement>("draw-clear").addEventListener("click", this.clearHandler);
    el<HTMLButtonElement>("draw-submit").addEventListener("click", this.submitHandler);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.cleanupDom());
  }

  private refreshStrokeCount(): void {
    this.strokesText?.destroy();
    const n = this.surface?.strokeCount ?? 0;
    // The DOM #draw-overlay (game.css: top 110px, #draw-frame 260px tall,
    // then toolbar + status) opaquely covers Phaser-canvas y=110..~460;
    // anything drawn on the Phaser canvas in that band is invisible behind
    // it. Render below the overlay's bottom edge so the live count is
    // actually visible while the player is drawing.
    this.strokesText = inkText(this, this.scale.width / 2, 490, `${n}/${MAX_STROKES} STROKES`, {
      size: 5,
      color: COLORS.inkSoft,
      align: "center",
    });
  }

  private async handleSubmit(): Promise<void> {
    if (!this.surface || this.surface.isEmpty) {
      if (this.statusEl) this.statusEl.textContent = "Draw something first.";
      return;
    }
    const submitBtn = el<HTMLButtonElement>("draw-submit");
    submitBtn.disabled = true;
    if (this.statusEl) this.statusEl.textContent = "Tracing your ink...";

    try {
      const res = await api.draw(this.surface.toSubmission());
      if (isApiError(res)) {
        if (this.statusEl) this.statusEl.textContent = `Rejected: ${res.reason.replace(/_/g, " ").toLowerCase()}`;
        submitBtn.disabled = false;
        return;
      }
      this.cleanupDom();
      saveLastFighter(res.fighter);
      this.showCelebration(res.fighter);
    } catch (err) {
      console.error("[Draw] submit failed:", err);
      if (this.statusEl) this.statusEl.textContent = "Could not reach the server. Try again.";
      submitBtn.disabled = false;
    }
  }

  private showCelebration(fighter: Fighter): void {
    this.children.removeAll(true);
    addPaperBg(this);
    addInkFlourishes(this);

    const cx = this.scale.width / 2;
    const previewY = 250;

    // Title stamps in with a slight punch.
    const title = inkText(this, cx, 48, "YOUR FIGHTER", { size: 8, color: COLORS.ink, align: "center" });
    title.setAlpha(0).setScale(0.6);
    this.tweens.add({ targets: title, alpha: 1, scale: 1, duration: 280, ease: "Back.easeOut" });

    const nick = inkText(this, cx, 78, fighter.nickname.slice(0, 24), {
      size: 5,
      color: COLORS.inkSoft,
      align: "center",
    });
    nick.setAlpha(0);
    this.tweens.add({ targets: nick, alpha: 1, duration: 320, delay: 120 });

    // Auto persona title from stroke count / mass (comedy fighter identity).
    const persona = generatePersonaTitle(fighter.strokeCount, fighter.stats.mass);
    if (fighter.drawingId) {
      savePersonaTitle(fighter.drawingId, persona);
    }

    // Paper chalk circle "arena" for the born fighter.
    const arena = this.add
      .circle(cx, previewY, (FOOTPRINT / 2) * 1.9 + 18, COLORS.paperShadow, 0)
      .setStrokeStyle(2, COLORS.chalk, 0.55)
      .setScale(0.4)
      .setAlpha(0);
    this.tweens.add({ targets: arena, scale: 1, alpha: 1, duration: 360, ease: "Cubic.easeOut" });

    // Fighter outline: starts tiny, grows into body, ink fills in.
    const body = fighterSilhouette(this, fighter.vertices, cx, previewY, {
      size: FOOTPRINT * 1.7,
      fill: COLORS.ink,
      fillAlpha: 0.95,
      stroke: COLORS.blood,
      strokeWidth: 3,
      winner: true,
      winnerColor: COLORS.blood,
    });
    body.setScale(0.08).setAlpha(0);

    // Persona under silhouette.
    const personaLabel = inkText(this, cx, previewY + 78, persona, {
      size: 4.5,
      color: COLORS.blood,
      align: "center",
    });
    personaLabel.setAlpha(0).setScale(0.7);

    this.tweens.add({
      targets: body,
      scale: 1,
      alpha: 1,
      duration: 620,
      delay: 80,
      ease: "Back.easeOut",
      onComplete: () => {
        stampThud();
        inkSplashBurst(this, cx, previewY, 16, COLORS.ink);
        inkSplashBurst(this, cx, previewY, 8, COLORS.blood);
        this.tweens.add({
          targets: personaLabel,
          alpha: 1,
          scale: 1,
          duration: 280,
          ease: "Back.easeOut",
        });
        // 2s Phaser Matter mini-spar so the doodle feels physical on birth.
        // Hide the static silhouette while the live body bounces in the ring.
        body.setVisible(false);
        this.miniSpar?.destroy();
        this.miniSpar = playMiniSpar(this, fighter, cx, previewY, (FOOTPRINT / 2) * 1.9 + 12);
        // Restore silhouette after spar so CTAs still show the fighter.
        this.time.delayedCall(2100, () => {
          this.miniSpar?.destroy();
          this.miniSpar = null;
          if (body.active) body.setVisible(true);
        });
      },
    });

    // Stamp pad behind the fanfare so ENTERED reads as a rubber stamp.
    const stampPad = this.add
      .rectangle(cx, 400, 300, 44, COLORS.paperShadow, 0)
      .setStrokeStyle(2.5, COLORS.blood, 0.85)
      .setAngle(-7)
      .setScale(0.4)
      .setAlpha(0);

    // Fanfare stamp.
    const fanfare = inkText(this, cx, 400, "ENTERED TONIGHT'S BRACKET", {
      size: 5.5,
      color: COLORS.blood,
      align: "center",
    });
    fanfare.setAlpha(0).setScale(0.5).setAngle(-8);
    this.tweens.add({
      targets: [stampPad, fanfare],
      alpha: 1,
      scale: 1,
      angle: -2,
      duration: 380,
      delay: 520,
      ease: "Back.easeOut",
      onStart: () => {
        stampThud();
        inkSplashBurst(this, cx, 400, 10, COLORS.blood);
      },
    });

    // Punchy stat line.
    const mass = fighter.stats.mass.toFixed(1);
    const reach = fighter.stats.reach.toFixed(1);
    const stam = fighter.stats.staminaCap.toFixed(0);
    const crit = Math.round(fighter.stats.critChance * 100);
    const statLine = inkText(this, cx, 448, `MASS ${mass}  ·  REACH ${reach}  ·  STAM ${stam}  ·  CRIT ${crit}%`, {
      size: 4,
      color: COLORS.ink,
      align: "center",
    });
    statLine.setAlpha(0);
    this.tweens.add({ targets: statLine, alpha: 1, duration: 280, delay: 680 });

    // Secondary detail under stats.
    inkText(this, cx, 480, "MOD QUEUE - FIGHTS IF APPROVED", {
      size: 3.5,
      color: COLORS.inkSoft,
      align: "center",
    }).setAlpha(0.85);

    // Big dual CTAs.
    const watchBg = this.add
      .rectangle(cx, 560, 300, 56, COLORS.ink, 1)
      .setStrokeStyle(3, COLORS.ink, 1)
      .setAlpha(0);
    const watchLabel = inkText(this, cx - 100, 557, "WATCH BRACKET", { size: 6, color: COLORS.paper });
    watchLabel.setAlpha(0);

    const againBg = this.add
      .rectangle(cx, 640, 300, 52, COLORS.paperShadow, 1)
      .setStrokeStyle(3, COLORS.ink, 1)
      .setAlpha(0);
    const againLabel = inkText(this, cx - 85, 637, "DRAW AGAIN", { size: 5.5, color: COLORS.ink });
    againLabel.setAlpha(0);

    this.tweens.add({
      targets: [watchBg, watchLabel, againBg, againLabel],
      alpha: 1,
      duration: 300,
      delay: 820,
      onComplete: () => {
        watchBg.setInteractive({ useHandCursor: true }).on("pointerdown", () => void this.goBracket());
        againBg.setInteractive({ useHandCursor: true }).on("pointerdown", () => void this.goHome());
      },
    });
  }

  private async goBracket(): Promise<void> {
    try {
      const init = await api.init();
      if (init.latestBracketDate) {
        this.scene.start("Bracket", { date: init.latestBracketDate });
        return;
      }
    } catch (err) {
      console.error("[Draw] goBracket init failed:", err);
    }
    // No bracket yet: fall back to home so the player isn't stuck.
    void this.goHome();
  }

  private async goHome(): Promise<void> {
    try {
      const init = await api.init();
      const data: HomeData = {
        username: init.username,
        hasSubmittedToday: init.hasSubmittedToday,
        rosterSize: init.rosterSize,
        ...(init.champion ? { champion: init.champion } : {}),
        ...(init.latestBracketDate ? { latestBracketDate: init.latestBracketDate } : {}),
      };
      this.scene.start("Home", data);
    } catch {
      this.scene.start("Home", { username: null, hasSubmittedToday: true, rosterSize: 0 });
    }
  }

  private cleanupDom(): void {
    this.miniSpar?.destroy();
    this.miniSpar = null;
    el<HTMLDivElement>("draw-overlay").classList.add("hidden");
    el<HTMLButtonElement>("draw-clear").removeEventListener("click", this.clearHandler);
    el<HTMLButtonElement>("draw-submit").removeEventListener("click", this.submitHandler);
    el<HTMLButtonElement>("draw-submit").disabled = false;
    this.surface?.destroy();
    this.surface = undefined;
  }
}
