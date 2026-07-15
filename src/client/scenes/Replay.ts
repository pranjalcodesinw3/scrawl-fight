/**
 * SCRAWL BRAWL — Replay: dual-mode fight playback (spec §6).
 * Prefers live Phaser Matter re-sim (shared/fightSim loop + seed) when
 * fighters carry vertices; falls back to pure keyframe lerp otherwise.
 * Server result remains authority for the winner banner.
 * After finish (and live freeze-frame), shows viral fight poster.
 */
import * as Phaser from "phaser";
import { api } from "../lib/net";
import { isApiError } from "../../shared/api";
import type { Fighter } from "../../shared/types";
import type { RingView } from "../lib/replayPlayer";
import { createFightPlayer, type FightPlayer } from "../lib/liveFight";
import { RING_RADIUS } from "../../shared/constants";
import { COLORS } from "../lib/palette";
import { inkText } from "../lib/inkFont";
import { crowdOoh } from "../lib/inkSfx";
import { showFightPoster, type FightPosterHandle } from "../lib/fightPoster";

export type ReplayData = {
  matchId: string;
};

export class Replay extends Phaser.Scene {
  private player: FightPlayer | undefined;
  private finished = false;
  private fighterA: Fighter | undefined;
  private fighterB: Fighter | undefined;
  private poster: FightPosterHandle | undefined;

  constructor() {
    super("Replay");
  }

  async create(data: ReplayData): Promise<void> {
    this.add.image(0, 0, "tex-paper").setOrigin(0, 0);
    inkText(this, this.scale.width / 2, 40, "REPLAY", { size: 8, color: COLORS.ink, align: "center" });

    const res = await api.replay(data.matchId);
    if (isApiError(res)) {
      inkText(this, this.scale.width / 2, 200, "REPLAY UNAVAILABLE", { size: 6, color: COLORS.inkSoft, align: "center" });
      this.addBackButton();
      return;
    }

    this.fighterA = res.fighterA;
    this.fighterB = res.fighterB;

    const view: RingView = {
      centerX: this.scale.width / 2,
      centerY: 420,
      scale: 300 / (RING_RADIUS * 2),
    };
    // Prefer live Matter re-sim; createFightPlayer falls back to lerp.
    this.player = createFightPlayer(this, res.replay, res.fighterA, res.fighterB, view);

    inkText(
      this,
      this.scale.width / 2,
      620,
      `${res.fighterA.nickname.slice(0, 14)}  VS  ${res.fighterB.nickname.slice(0, 14)}`,
      { size: 5, color: COLORS.inkSoft, align: "center" }
    );

    this.addBackButton();
  }

  override update(_time: number, delta: number): void {
    if (!this.player || this.finished) return;
    const done = this.player.update(delta);
    if (done) {
      this.finished = true;
      crowdOoh();
      this.cameras.main.shake(140, 0.006);
      this.showPoster();
    }
  }

  private showPoster(): void {
    if (!this.fighterA || !this.fighterB || !this.player) return;
    const winnerId = this.player.winner;
    const winner = winnerId === this.fighterA.drawingId ? this.fighterA : this.fighterB;
    const loser = winnerId === this.fighterA.drawingId ? this.fighterB : this.fighterA;
    this.poster?.destroy();
    this.poster = showFightPoster(this, {
      winner,
      loser,
      y: 380,
      onClose: () => {
        this.poster?.destroy();
        this.poster = undefined;
      },
    });
  }

  private addBackButton(): void {
    // Goes through Boot -> Home (fresh /api/init), not back to the specific
    // bracket round the player came from — label must say what actually
    // happens, not "BACK BRACKET" which promised a return-to-round that
    // this scene has no data to reconstruct.
    const btn = this.add.rectangle(this.scale.width / 2, this.scale.height - 50, 220, 50, COLORS.ink, 1).setStrokeStyle(3, COLORS.ink);
    inkText(this, this.scale.width / 2 - 75, this.scale.height - 53, "BACK HOME", { size: 5.5, color: COLORS.paper });
    btn.setInteractive({ useHandCursor: true }).on("pointerdown", () => this.scene.start("Boot"));
  }
}
