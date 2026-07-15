/**
 * SCRAWL BRAWL — Draw: the whole capture -> submit -> trace-result loop
 * (spec §3, §4, §5). After a successful trace the fighter outline grows on
 * the paper with ink-splash fanfare so the doodle feels like a born fighter.
 * Same-session payoff: if a champion exists, auto-spar them live; else
 * mini-spar is unavoidable. POST RESULT lands on the feed when possible.
 */
import * as Phaser from "phaser";
import { DrawingSurface } from "../lib/canvas";
import { api } from "../lib/net";
import { isApiError } from "../../shared/api";
import type { Fighter, FightReplay, StrokePoint } from "../../shared/types";
import { CANVAS_LOGICAL_SIZE, FOOTPRINT, MAX_STROKES, RING_RADIUS } from "../../shared/constants";
import { fightSeedFromMatchId } from "../../shared/fightSim";
import { COLORS } from "../lib/palette";
import { inkText } from "../lib/inkFont";
import { confettiBurst, fighterSilhouette, inkSplashBurst, saveLastFighter } from "../lib/fighterInk";
import { LiveMatterFight, playMiniSpar, type FightPlayer, type MiniSparHandle } from "../lib/liveFight";
import type { RingView } from "../lib/replayPlayer";
import { showFightPoster, type FightPosterHandle } from "../lib/fightPoster";
import { paperRustle, stampThud } from "../lib/inkSfx";
import { addInkFlourishes, addPaperBg } from "../lib/textures";
import {
  buildEntryCopy,
  generatePersonaTitle,
  savePersonaTitle,
  shareToFeedOrClipboard,
} from "../lib/viral";
import type { HomeData } from "./Home";

export interface DrawData {
  username: string | null;
  champion?: Fighter;
}

/** DOM draw-frame is 260px, overlay top is 110px (game.css / game.html). */
const DRAW_FRAME_SIZE = 260;
const DRAW_OVERLAY_TOP = 110;

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Draw: missing #${id}`);
  return found as T;
}

export class Draw extends Phaser.Scene {
  private surface: DrawingSurface | undefined;
  private statusEl: HTMLElement | undefined;
  private statsEl: HTMLElement | undefined;
  private miniSpar: MiniSparHandle | null = null;
  private sparPlayer: FightPlayer | null = null;
  private sparDone = false;
  private poster: FightPosterHandle | null = null;
  private champion: Fighter | undefined;
  private myFighter: Fighter | undefined;
  /** First completed stroke toast ("Ink becomes its body...") once per canvas life. */
  private firstStrokeToastShown = false;
  private clearHandler = (): void => this.handleClear();
  private submitHandler = (): void => void this.handleSubmit();

  constructor() {
    super("Draw");
  }

  create(data: DrawData): void {
    this.champion = data.champion;
    this.myFighter = undefined;
    this.sparPlayer = null;
    this.sparDone = false;
    this.poster = null;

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
    this.statsEl = el<HTMLElement>("draw-stats");
    this.surface = new DrawingSurface(canvasEl, {
      onChange: () => this.refreshLiveHud(),
      onStrokeEnd: (pt) => this.onStrokeEnd(pt),
    });
    this.refreshLiveHud();

    el<HTMLButtonElement>("draw-clear").addEventListener("click", this.clearHandler);
    el<HTMLButtonElement>("draw-submit").addEventListener("click", this.submitHandler);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.cleanupDom());
  }

  override update(_time: number, delta: number): void {
    if (!this.sparPlayer || this.sparDone) return;
    const done = this.sparPlayer.update(delta);
    if (done) {
      this.sparDone = true;
      this.onChampSparFinished();
    }
  }

  private refreshLiveHud(): void {
    if (!this.statsEl) return;
    const stats = this.surface?.estimateLiveStats() ?? { mass: 0, reach: 0, strokes: 0 };
    if (stats.strokes === 0) {
      this.statsEl.textContent = `MASS -- · REACH -- · STROKES 0/${MAX_STROKES}`;
      this.statsEl.classList.remove("hot");
      return;
    }
    const mass = Math.round(stats.mass);
    const reach = Math.round(stats.reach);
    this.statsEl.textContent = `MASS ${mass} · REACH ${reach} · STROKES ${stats.strokes}/${MAX_STROKES}`;
    // Heat the HUD as the champion grows (mass above midpoint of band).
    this.statsEl.classList.toggle("hot", mass >= 12 || stats.strokes >= 8);
  }

  /** Map logical canvas point -> Phaser stage coords for ink splash juice. */
  private logicalToStage(pt: StrokePoint): { x: number; y: number } {
    const frameLeft = (this.scale.width - DRAW_FRAME_SIZE) / 2;
    const lx = pt[0] / CANVAS_LOGICAL_SIZE;
    const ly = pt[1] / CANVAS_LOGICAL_SIZE;
    return {
      x: frameLeft + lx * DRAW_FRAME_SIZE,
      y: DRAW_OVERLAY_TOP + ly * DRAW_FRAME_SIZE,
    };
  }

  private onStrokeEnd(pt: StrokePoint): void {
    const { x, y } = this.logicalToStage(pt);
    inkSplashBurst(this, x, y, 7, COLORS.ink);
    // Tiny secondary speck of blood ink on heavier strokes.
    const n = this.surface?.strokeCount ?? 0;
    if (n >= 3) {
      inkSplashBurst(this, x, y, 3, COLORS.blood);
    }
    // First completed stroke: ink-to-body toast (C.A.T.S. "first contact" of the doodle).
    if (n === 1 && !this.firstStrokeToastShown) {
      this.firstStrokeToastShown = true;
      if (this.statusEl) {
        this.statusEl.textContent = "Ink becomes its body...";
        window.setTimeout(() => {
          if (this.statusEl?.textContent === "Ink becomes its body...") {
            this.statusEl.textContent = "";
          }
        }, 1800);
      }
    }
  }

  private handleClear(): void {
    paperRustle();
    this.surface?.clear();
    this.firstStrokeToastShown = false;
    const btn = el<HTMLButtonElement>("draw-clear");
    btn.classList.remove("ink-btn-snap");
    // Force reflow so the snap animation restarts on rapid clears.
    void btn.offsetWidth;
    btn.classList.add("ink-btn-snap");
    window.setTimeout(() => btn.classList.remove("ink-btn-snap"), 180);
    // Soft center splash so the wipe feels physical.
    const cx = this.scale.width / 2;
    const cy = DRAW_OVERLAY_TOP + DRAW_FRAME_SIZE / 2;
    inkSplashBurst(this, cx, cy, 5, COLORS.inkSoft);
    if (this.statusEl) {
      this.statusEl.textContent = "Wiped clean.";
      window.setTimeout(() => {
        if (this.statusEl?.textContent === "Wiped clean.") this.statusEl.textContent = "";
      }, 500);
    }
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
      this.myFighter = res.fighter;
      const { markMission } = await import("../../shared/rewards");
      markMission("ink");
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
    const cam = this.cameras.main;
    const champ = this.champion;
    const fightChamp =
      !!champ &&
      champ.drawingId !== fighter.drawingId &&
      Array.isArray(champ.vertices) &&
      champ.vertices.length >= 3;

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
        cam.shake(140, 0.012);
        inkSplashBurst(this, cx, previewY, 16, COLORS.ink);
        inkSplashBurst(this, cx, previewY, 8, COLORS.blood);
        confettiBurst(this, cx, previewY, 32);
        this.tweens.add({
          targets: personaLabel,
          alpha: 1,
          scale: 1,
          duration: 280,
          ease: "Back.easeOut",
        });

        if (fightChamp && champ) {
          // Same-session live spar vs defending champion (unavoidable).
          body.setVisible(false);
          arena.setVisible(false);
          personaLabel.setVisible(false);
          this.time.delayedCall(420, () => {
            this.startChampSpar(fighter, champ);
          });
        } else {
          // No champ: mini-spar bounce is unavoidable, then entry share CTAs.
          body.setVisible(false);
          this.miniSpar?.destroy();
          this.miniSpar = playMiniSpar(this, fighter, cx, previewY, (FOOTPRINT / 2) * 1.9 + 12);
          this.time.delayedCall(2100, () => {
            this.miniSpar?.destroy();
            this.miniSpar = null;
            if (body.active) body.setVisible(true);
            this.showPostSubmitCtas(fighter, /* offerEntryShare */ true);
          });
        }
      },
    });

    if (!fightChamp) {
      // Stamp + stats only for non-champ path (champ path re-paints for the ring).
      this.showEntryStamp(cx, cam);
    }
  }

  private showEntryStamp(cx: number, cam: Phaser.Cameras.Scene2D.Camera): void {
    const stampPad = this.add
      .rectangle(cx, 400, 300, 44, COLORS.paperShadow, 0)
      .setStrokeStyle(2.5, COLORS.blood, 0.85)
      .setAngle(-7)
      .setScale(0.4)
      .setAlpha(0);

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
        cam.shake(90, 0.007);
        inkSplashBurst(this, cx, 400, 10, COLORS.blood);
        confettiBurst(this, cx, 400, 14);
      },
    });
  }

  /**
   * Live Phaser Matter fight vs champion. Seed from matchId; live ringout decides winner.
   */
  private startChampSpar(me: Fighter, champ: Fighter): void {
    this.children.removeAll(true);
    addPaperBg(this);
    addInkFlourishes(this);

    const cx = this.scale.width / 2;
    inkText(this, cx, 36, "SPAR THE CHAMP", { size: 8, color: COLORS.blood, align: "center" });
    inkText(
      this,
      cx,
      68,
      `${me.nickname.slice(0, 12)}  VS  ${champ.nickname.slice(0, 12)}`.toUpperCase(),
      { size: 4.5, color: COLORS.inkSoft, align: "center" }
    );

    // Lightweight seed-only replay: live Matter decides the winner (no packed frames).
    const matchId = `spar_${me.drawingId}_${champ.drawingId}`;
    const emptyFrames = { ids: "", xs: "", ys: "", as: "", ticks: "", counts: "" };
    const replay: FightReplay = {
      v: 1,
      matchId,
      fighterA: me.drawingId,
      fighterB: champ.drawingId,
      seed: fightSeedFromMatchId(matchId),
      frames: emptyFrames,
      // Placeholder; LiveMatterFight overwrites via live ringout / timeout.
      result: {
        winner: me.drawingId,
        loser: champ.drawingId,
        marginType: "timeout",
        durationMs: 0,
      },
    };

    const view: RingView = {
      centerX: cx,
      centerY: 400,
      scale: 280 / (RING_RADIUS * 2),
    };

    try {
      // Live Matter only (no packed-frame lerp). Empty frames are intentional.
      this.sparPlayer = new LiveMatterFight(this, replay, me, champ, view);
      this.sparDone = false;
    } catch (err) {
      console.error("[Draw] LiveMatterFight spar failed:", err);
      this.fallbackMiniThenCtas(me);
    }
  }

  private fallbackMiniThenCtas(fighter: Fighter): void {
    const cx = this.scale.width / 2;
    const cy = 320;
    this.miniSpar?.destroy();
    this.miniSpar = playMiniSpar(this, fighter, cx, cy, 90);
    this.time.delayedCall(2100, () => {
      this.miniSpar?.destroy();
      this.miniSpar = null;
      this.showPostSubmitCtas(fighter, true);
    });
  }

  private onChampSparFinished(): void {
    if (!this.myFighter || !this.champion || !this.sparPlayer) {
      if (this.myFighter) this.showPostSubmitCtas(this.myFighter, /* offerEntryShare */ true);
      return;
    }
    const winnerId = this.sparPlayer.winner;
    const a = this.myFighter;
    const b = this.champion;
    const winner = winnerId === a.drawingId ? a : b;
    const loser = winnerId === a.drawingId ? b : a;

    // Destroy live fight visuals so the poster is readable on clean paper.
    this.sparPlayer.destroy();
    this.sparPlayer = null;

    this.children.removeAll(true);
    addPaperBg(this);
    addInkFlourishes(this);

    this.poster?.destroy();
    this.poster = showFightPoster(this, {
      winner,
      loser,
      y: 340,
      onClose: () => {
        this.poster?.destroy();
        this.poster = null;
        // Poster already offered POST RESULT; nav + entry share as backup.
        this.showPostSubmitCtas(a, true);
      },
    });
  }

  /**
   * Post-submit CTAs: POST RESULT (feed or clipboard), WATCH BRACKET, HOME.
   * After a champ spar the poster already posts fight copy; entry share still
   * works as a backup brag for "I entered tonight".
   */
  private showPostSubmitCtas(fighter: Fighter, offerEntryShare: boolean): void {
    const cx = this.scale.width / 2;
    let y = 500;

    const mass = fighter.stats.mass.toFixed(1);
    const reach = fighter.stats.reach.toFixed(1);
    const stam = fighter.stats.staminaCap.toFixed(0);
    const crit = Math.round(fighter.stats.critChance * 100);
    inkText(this, cx, y - 70, `MASS ${mass}  ·  REACH ${reach}  ·  STAM ${stam}  ·  CRIT ${crit}%`, {
      size: 4,
      color: COLORS.ink,
      align: "center",
    });
    inkText(this, cx, y - 42, "MOD QUEUE - FIGHTS IF APPROVED", {
      size: 3.5,
      color: COLORS.inkSoft,
      align: "center",
    });

    if (offerEntryShare) {
      const shareBg = this.add
        .rectangle(cx, y, 300, 52, COLORS.blood, 1)
        .setStrokeStyle(3, COLORS.ink, 1)
        .setInteractive({ useHandCursor: true });
      inkText(this, cx, y - 3, "POST RESULT", { size: 5.5, color: COLORS.paper, align: "center" });

      let shareBusy = false;
      shareBg.on("pointerdown", () => {
        if (shareBusy) return;
        shareBusy = true;
        const text = buildEntryCopy(fighter);
        void shareToFeedOrClipboard(text, async (t) => {
          const res = await api.share(t);
          if (isApiError(res)) return { ok: false };
          return { ok: true, commentId: res.commentId };
        }).then((status) => {
          shareBusy = false;
          stampThud();
          inkSplashBurst(this, cx, y, 8, COLORS.blood);
          const msg =
            status === "posted" ? "POSTED" : status === "copied" ? "COPIED" : "FAILED";
          const flash = inkText(this, cx, y + 36, msg, {
            size: 3.5,
            color: status === "failed" ? COLORS.inkSoft : COLORS.blood,
            align: "center",
          });
          this.time.delayedCall(1400, () => flash.destroy());
        });
      });
      y += 70;
    }

    const watchBg = this.add
      .rectangle(cx, y, 300, 48, COLORS.ink, 1)
      .setStrokeStyle(3, COLORS.ink, 1)
      .setInteractive({ useHandCursor: true });
    inkText(this, cx, y - 3, "WATCH BRACKET", { size: 5.5, color: COLORS.paper, align: "center" });
    watchBg.on("pointerdown", () => void this.goBracket());

    const homeY = y + 62;
    const homeBg = this.add
      .rectangle(cx, homeY, 300, 44, COLORS.paperShadow, 1)
      .setStrokeStyle(3, COLORS.ink, 1)
      .setInteractive({ useHandCursor: true });
    inkText(this, cx, homeY - 3, "HOME", { size: 5, color: COLORS.ink, align: "center" });
    homeBg.on("pointerdown", () => void this.goHome());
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
    this.sparPlayer?.destroy();
    this.sparPlayer = null;
    this.poster?.destroy();
    this.poster = null;
    el<HTMLDivElement>("draw-overlay").classList.add("hidden");
    el<HTMLButtonElement>("draw-clear").removeEventListener("click", this.clearHandler);
    el<HTMLButtonElement>("draw-submit").removeEventListener("click", this.submitHandler);
    el<HTMLButtonElement>("draw-submit").disabled = false;
    el<HTMLButtonElement>("draw-clear").classList.remove("ink-btn-snap");
    if (this.statsEl) {
      this.statsEl.textContent = "";
      this.statsEl.classList.remove("hot");
    }
    this.surface?.destroy();
    this.surface = undefined;
  }
}
