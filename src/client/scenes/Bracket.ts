/**
 * SCRAWL BRAWL — Bracket: one round per screen (no scrolling), paged with
 * prev/next. Each match row shows ink silhouettes of both fighters so the
 * doodles (the product) are visible, not just nicknames. Tap opens poster
 * for resolved matches (watch replay from poster) or replay when available.
 */
import * as Phaser from "phaser";
import type { Bracket as BracketData, BracketMatch, Fighter } from "../../shared/types";
import { api } from "../lib/net";
import { isApiError } from "../../shared/api";
import { COLORS } from "../lib/palette";
import { inkText, inkTextWidth } from "../lib/inkFont";
import { confettiBurst, fighterSilhouetteFrom } from "../lib/fighterInk";
import { addInkFlourishes, addPaperBg } from "../lib/textures";
import { dramaBadges, isUpset, type DramaBadge } from "../lib/viral";
import { showFightPoster, type FightPosterHandle } from "../lib/fightPoster";
import type { ReplayData } from "./Replay";

export type BracketSceneData = {
  date: string;
};

/** Usable vertical band for match rows (title + nav above, back btn below). */
const ROW_BAND_TOP = 128;
const ROW_BAND_BOTTOM = 760;
const ROW_WIDTH = 348;
const INK_SIZE = 34;

function nameOf(fighters: Record<string, Fighter>, id: string | undefined): string {
  if (!id) return "-";
  const f = fighters[id];
  return f ? f.nickname.slice(0, 12) : id.slice(-6);
}

export class Bracket extends Phaser.Scene {
  private bracket: BracketData | undefined;
  private fighters: Record<string, Fighter> = {};
  private roundIndex = 0;
  private rowLayer: Phaser.GameObjects.Container | undefined;
  private poster: FightPosterHandle | undefined;

  constructor() {
    super("Bracket");
  }

  async create(data: BracketSceneData): Promise<void> {
    addPaperBg(this);
    addInkFlourishes(this);
    inkText(this, this.scale.width / 2, 36, "TONIGHT'S BRACKET", { size: 8, color: COLORS.ink, align: "center" });

    const res = await api.bracket(data.date);
    if (isApiError(res)) {
      inkText(this, this.scale.width / 2, 200, "NO BRACKET AVAILABLE YET", { size: 6, color: COLORS.inkSoft, align: "center" });
      this.addBackButton();
      return;
    }
    this.bracket = res.bracket;
    this.fighters = res.fighters;
    this.roundIndex = this.bracket.rounds.length - 1; // land on the final by default

    this.renderNav();
    this.renderRound();
    this.addBackButton();
  }

  private renderNav(): void {
    if (!this.bracket) return;
    const total = this.bracket.rounds.length;
    inkText(this, this.scale.width / 2, 78, `ROUND ${this.roundIndex + 1} OF ${total}`, {
      size: 5.5,
      color: COLORS.inkSoft,
      align: "center",
    });

    const prev = this.add.rectangle(44, 80, 52, 44, COLORS.ink, this.roundIndex > 0 ? 1 : 0.3).setStrokeStyle(2, COLORS.ink);
    inkText(this, 30, 70, "<", { size: 7, color: COLORS.paper });
    if (this.roundIndex > 0) {
      prev.setInteractive({ useHandCursor: true }).on("pointerdown", () => {
        this.roundIndex--;
        this.refresh();
      });
    }

    const next = this.add
      .rectangle(this.scale.width - 44, 80, 52, 44, COLORS.ink, this.roundIndex < total - 1 ? 1 : 0.3)
      .setStrokeStyle(2, COLORS.ink);
    inkText(this, this.scale.width - 58, 70, ">", { size: 7, color: COLORS.paper });
    if (this.roundIndex < total - 1) {
      next.setInteractive({ useHandCursor: true }).on("pointerdown", () => {
        this.roundIndex++;
        this.refresh();
      });
    }
  }

  private refresh(): void {
    this.poster?.destroy();
    this.poster = undefined;
    this.children.removeAll(true);
    addPaperBg(this);
    addInkFlourishes(this);
    inkText(this, this.scale.width / 2, 36, "TONIGHT'S BRACKET", { size: 8, color: COLORS.ink, align: "center" });
    this.renderNav();
    this.renderRound();
    this.addBackButton();
  }

  private renderRound(): void {
    if (!this.bracket) return;
    const round = this.bracket.rounds[this.roundIndex];
    if (!round) return;
    this.rowLayer?.destroy();
    this.rowLayer = this.add.container(0, 0);

    const n = Math.max(round.length, 1);
    const bandH = ROW_BAND_BOTTOM - ROW_BAND_TOP;
    // Fit every match of this round on one 390x844 screen, no scroll.
    const rowH = Math.min(78, Math.floor(bandH / n));
    const inkSize = Math.max(22, Math.min(INK_SIZE, rowH - 18));

    round.forEach((match, i) => {
      const y = ROW_BAND_TOP + rowH * i + rowH / 2;
      const row = this.buildRow(match, y, rowH - 6, inkSize);
      this.rowLayer?.add(row);
    });
  }

  private buildRow(match: BracketMatch, y: number, rowH: number, inkSize: number): Phaser.GameObjects.Container {
    const container = this.add.container(this.scale.width / 2, y);
    const bg = this.add.rectangle(0, 0, ROW_WIDTH, rowH, COLORS.paperShadow, 0.85).setStrokeStyle(2, COLORS.chalk);
    container.add(bg);

    const totalRounds = this.bracket?.rounds.length ?? 1;
    const badges = dramaBadges(match, this.fighters, this.roundIndex, totalRounds);
    this.addDramaBadges(container, badges, rowH);

    if (match.bye) {
      const survivorId = match.winner ?? match.fighterA ?? match.fighterB;
      const survivor = this.fighters[survivorId ?? ""];
      const ink = fighterSilhouetteFrom(this, survivor, -ROW_WIDTH / 2 + 28, 0, {
        size: inkSize + 4,
        winner: true,
        winnerColor: COLORS.gold,
      });
      container.add(ink);
      this.pulseWinner(ink);
      const label = inkText(this, -ROW_WIDTH / 2 + 52, -6, `${nameOf(this.fighters, survivorId)} - BYE`, {
        size: 4.5,
        color: COLORS.inkSoft,
      });
      container.add(label);
      // Results-ready bye: soft stamp pulse + tiny confetti on the survivor name.
      this.stampPulseName(label);
      confettiBurst(this, this.scale.width / 2 - ROW_WIDTH / 2 + 90, y, 8);
      return container;
    }

    const a = this.fighters[match.fighterA ?? ""];
    const b = this.fighters[match.fighterB ?? ""];
    const aWins = match.winner === match.fighterA;
    const bWins = match.winner === match.fighterB;
    const aColor = aWins ? COLORS.blood : COLORS.ink;
    const bColor = bWins ? COLORS.blood : COLORS.ink;

    // Layout: [inkA] nameA   VS   nameB [inkB]
    const leftInkX = -ROW_WIDTH / 2 + 26;
    const rightInkX = ROW_WIDTH / 2 - 26;
    const nameSize = 4;
    const aName = nameOf(this.fighters, match.fighterA);
    const bName = nameOf(this.fighters, match.fighterB);

    const inkA = fighterSilhouetteFrom(this, a, leftInkX, 0, {
      size: aWins ? inkSize + 4 : inkSize,
      fill: COLORS.ink,
      winner: aWins,
      winnerColor: COLORS.blood,
    });
    container.add(inkA);
    if (aWins) this.pulseWinner(inkA);
    const aNameLabel = inkText(this, leftInkX + inkSize * 0.55 + 4, -6, aName, {
      size: nameSize,
      color: aColor,
    });
    container.add(aNameLabel);
    if (aWins) {
      this.stampPulseName(aNameLabel);
      confettiBurst(this, this.scale.width / 2 + leftInkX + inkSize * 0.5, y - 2, 10);
    }

    container.add(inkText(this, 0, -6, "VS", { size: 4.5, color: COLORS.inkSoft, align: "center" }));

    const inkB = fighterSilhouetteFrom(this, b, rightInkX, 0, {
      size: bWins ? inkSize + 4 : inkSize,
      fill: COLORS.ink,
      winner: bWins,
      winnerColor: COLORS.blood,
    });
    container.add(inkB);
    if (bWins) this.pulseWinner(inkB);
    const bNameW = inkTextWidth(bName, nameSize);
    const bNameLabel = inkText(this, rightInkX - inkSize * 0.55 - 4 - bNameW, -6, bName, {
      size: nameSize,
      color: bColor,
    });
    container.add(bNameLabel);
    if (bWins) {
      this.stampPulseName(bNameLabel);
      confettiBurst(this, this.scale.width / 2 + rightInkX - inkSize * 0.5, y - 2, 10);
    }

    // Resolved upset micro-stamp on the row.
    if (match.winner && a && b) {
      const winner = match.winner === a.drawingId ? a : b;
      const loser = match.winner === a.drawingId ? b : a;
      if (isUpset(winner, loser)) {
        container.add(
          inkText(this, 0, rowH / 2 - 12, "UPSET!", {
            size: 3.2,
            color: COLORS.gold,
            align: "center",
          })
        );
      }
    }

    if (match.winner && a && b) {
      // Opening a resolved match: viral poster first, then optional replay.
      bg.setInteractive({ useHandCursor: true }).on("pointerdown", () => {
        this.openResolvedPoster(match, a, b);
      });
    } else if (match.replayId) {
      bg.setInteractive({ useHandCursor: true }).on("pointerdown", () => {
        const replayData: ReplayData = { matchId: match.replayId! };
        this.scene.start("Replay", replayData);
      });
    }
    return container;
  }

  private openResolvedPoster(match: BracketMatch, a: Fighter, b: Fighter): void {
    const winner = match.winner === a.drawingId ? a : b;
    const loser = match.winner === a.drawingId ? b : a;
    this.poster?.destroy();
    const opts: Parameters<typeof showFightPoster>[1] = {
      winner,
      loser,
      y: 400,
      onClose: () => {
        this.poster?.destroy();
        this.poster = undefined;
      },
    };
    if (match.replayId) {
      const replayId = match.replayId;
      opts.onWatch = () => {
        this.poster?.destroy();
        this.poster = undefined;
        const replayData: ReplayData = { matchId: replayId };
        this.scene.start("Replay", replayData);
      };
    }
    this.poster = showFightPoster(this, opts);
  }

  private addDramaBadges(
    container: Phaser.GameObjects.Container,
    badges: DramaBadge[],
    rowH: number
  ): void {
    // Prefer shareable drama tags; BYE is already in the name line.
    const show = badges.filter((b) => b !== "BYE").slice(0, 2);
    if (show.length === 0) return;
    let x = -ROW_WIDTH / 2 + 8;
    const by = -rowH / 2 + 8;
    for (const badge of show) {
      const color =
        badge === "FINAL" ? COLORS.blood : badge === "GRUDGE" ? COLORS.gold : COLORS.inkSoft;
      const label = badge === "UPSET PATH" ? "UPSET PATH" : badge;
      const w = Math.min(110, 10 + label.length * 7.5);
      const pill = this.add.rectangle(x + w / 2, by, w, 14, COLORS.paper, 0.95).setStrokeStyle(1.5, color, 0.9);
      container.add(pill);
      container.add(
        inkText(this, x + 4, by - 5, label, {
          size: 2.8,
          color,
        })
      );
      x += w + 6;
    }
  }

  /** Soft winner-ring pulse so the victorious doodle reads as champ. */
  private pulseWinner(target: Phaser.GameObjects.Container): void {
    this.tweens.add({
      targets: target,
      scaleX: 1.08,
      scaleY: 1.08,
      duration: 420,
      yoyo: true,
      repeat: 2,
      ease: "Sine.easeInOut",
    });
  }

  /** Rubber-stamp pulse on winner nickname when results are on screen. */
  private stampPulseName(target: Phaser.GameObjects.Container): void {
    target.setScale(1);
    this.tweens.add({
      targets: target,
      scaleX: 1.14,
      scaleY: 1.14,
      duration: 360,
      yoyo: true,
      repeat: 3,
      ease: "Sine.easeInOut",
    });
  }

  private addBackButton(): void {
    const btn = this.add.rectangle(this.scale.width / 2, this.scale.height - 42, 220, 48, COLORS.ink, 1).setStrokeStyle(3, COLORS.ink);
    inkText(this, this.scale.width / 2 - 75, this.scale.height - 45, "BACK HOME", { size: 5.5, color: COLORS.paper });
    btn.setInteractive({ useHandCursor: true }).on("pointerdown", () => this.scene.start("Boot"));
  }
}
