/**
 * Exhibition grudge: live Matter spar vs a friend's latest ink.
 * Same-session payoff for "challenge a friend" without waiting for nightly.
 */
import * as Phaser from "phaser";
import type { Fighter, FightReplay } from "../../shared/types";
import { RING_RADIUS } from "../../shared/constants";
import { fightSeedFromMatchId } from "../../shared/fightSim";
import { COLORS } from "../lib/palette";
import { inkText } from "../lib/inkFont";
import { addInkFlourishes, addPaperBg } from "../lib/textures";
import { LiveMatterFight } from "../lib/liveFight";
import type { RingView } from "../lib/replayPlayer";
import { showFightPoster } from "../lib/fightPoster";
import { api } from "../lib/net";
import { shareToFeedOrClipboard } from "../lib/viral";
import { isApiError } from "../../shared/api";
import type { HomeData } from "./Home";
import { markMission } from "../../shared/rewards";

export type GrudgeData = {
  me: Fighter;
  them: Fighter;
  home: HomeData;
};

export class Grudge extends Phaser.Scene {
  private sparPlayer: LiveMatterFight | null = null;
  private sparDone = false;
  private home!: HomeData;
  private me!: Fighter;
  private them!: Fighter;

  constructor() {
    super("Grudge");
  }

  create(data: GrudgeData): void {
    this.me = data.me;
    this.them = data.them;
    this.home = data.home;
    this.sparDone = false;
    this.sparPlayer = null;

    addPaperBg(this);
    addInkFlourishes(this);

    const cx = this.scale.width / 2;
    inkText(this, cx, 36, "GRUDGE MATCH", { size: 8, color: COLORS.blood, align: "center" });
    inkText(
      this,
      cx,
      68,
      `${this.me.nickname.slice(0, 12)}  VS  ${this.them.nickname.slice(0, 12)}`.toUpperCase(),
      { size: 4.5, color: COLORS.inkSoft, align: "center" }
    );

    const matchId = `grudge_${this.me.drawingId}_${this.them.drawingId}_${Date.now()}`;
    const emptyFrames = { ids: "", xs: "", ys: "", as: "", ticks: "", counts: "" };
    const replay: FightReplay = {
      v: 1,
      matchId,
      fighterA: this.me.drawingId,
      fighterB: this.them.drawingId,
      seed: fightSeedFromMatchId(matchId),
      frames: emptyFrames,
      result: {
        winner: this.me.drawingId,
        loser: this.them.drawingId,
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
      this.sparPlayer = new LiveMatterFight(this, replay, this.me, this.them, view);
    } catch (err) {
      console.error("[Grudge] LiveMatterFight failed:", err);
      this.goHome();
    }
  }

  override update(_t: number, dt: number): void {
    if (!this.sparPlayer || this.sparDone) return;
    const done = this.sparPlayer.update(dt);
    if (!done) return;
    this.sparDone = true;
    const winnerId = this.sparPlayer.winner;
    const won = winnerId === this.me.drawingId;
    const winner = won ? this.me : this.them;
    const loser = won ? this.them : this.me;
    this.sparPlayer.destroy();
    this.sparPlayer = null;

    markMission("grudge");
    if (won) markMission("spar");

    this.children.removeAll(true);
    addPaperBg(this);
    addInkFlourishes(this);

    showFightPoster(this, {
      winner,
      loser,
      y: 340,
      onClose: () => this.goHome(),
    });

    const themName = this.them.userId || this.them.nickname;
    const line = won
      ? `I beat u/${themName} in a SCRAWL BRAWL grudge match. Draw your counter.`
      : `u/${themName} just wrecked my ink in SCRAWL BRAWL. Rematch.`;
    void shareToFeedOrClipboard(line, async (t) => {
      const res = await api.share(t);
      if (isApiError(res)) return { ok: false };
      return { ok: true, commentId: res.commentId };
    });
  }

  private goHome(): void {
    this.sparPlayer?.destroy();
    this.sparPlayer = null;
    this.scene.start("Home", this.home);
  }
}
