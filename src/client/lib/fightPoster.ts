/**
 * SCRAWL BRAWL — fight poster panel: two ink silhouettes, VS, WINS/UPSET stamp,
 * comedy subtitle, POST RESULT (feed comment) with clipboard fallback.
 */
import * as Phaser from "phaser";
import type { Fighter } from "../../shared/types";
import { COLORS } from "./palette";
import { inkText } from "./inkFont";
import { fighterSilhouetteFrom, inkSplashBurst } from "./fighterInk";
import {
  buildPosterCopy,
  posterStamp,
  posterSubtitle,
  shareToFeedOrClipboard,
} from "./viral";
import { stampThud } from "./inkSfx";
import { api } from "./net";
import { isApiError } from "../../shared/api";

export type FightPosterOpts = {
  winner: Fighter;
  loser: Fighter;
  /** Optional: secondary CTA (e.g. watch replay from bracket). */
  onWatch?: () => void;
  onClose?: () => void;
  /** Vertical anchor (default near mid-stage). */
  y?: number;
};

export type FightPosterHandle = {
  destroy(): void;
};

/**
 * Full poster panel. Caller owns scene lifecycle; destroy on scene shutdown.
 */
export function showFightPoster(scene: Phaser.Scene, opts: FightPosterOpts): FightPosterHandle {
  const cx = scene.scale.width / 2;
  const y = opts.y ?? 400;
  const root = scene.add.container(0, 0).setDepth(200);

  // Dim paper veil.
  const veil = scene.add
    .rectangle(cx, scene.scale.height / 2, scene.scale.width + 4, scene.scale.height + 4, COLORS.ink, 0.45)
    .setInteractive();
  root.add(veil);

  const panelH = opts.onWatch ? 420 : 360;
  const panel = scene.add
    .rectangle(cx, y, 340, panelH, COLORS.paper, 1)
    .setStrokeStyle(4, COLORS.ink, 1);
  root.add(panel);

  // Corner chalk flourishes.
  const chalk = scene.add.graphics();
  chalk.lineStyle(2, COLORS.chalk, 0.5);
  chalk.strokeRect(cx - 162, y - panelH / 2 + 8, 324, panelH - 16);
  root.add(chalk);

  const stamp = posterStamp(opts.winner, opts.loser);
  const isUpset = stamp === "UPSET!";
  const title = inkText(scene, cx, y - panelH / 2 + 28, "SCRAWL BRAWL", {
    size: 6,
    color: COLORS.ink,
    align: "center",
  });
  root.add(title);

  const silY = y - 40;
  const left = fighterSilhouetteFrom(scene, opts.loser, cx - 90, silY, {
    size: 72,
    fill: COLORS.inkSoft,
    fillAlpha: 0.75,
    stroke: COLORS.ink,
    strokeWidth: 2,
  });
  left.setAlpha(0.7);
  root.add(left);

  const right = fighterSilhouetteFrom(scene, opts.winner, cx + 90, silY, {
    size: 86,
    fill: COLORS.ink,
    fillAlpha: 0.95,
    stroke: COLORS.blood,
    strokeWidth: 3,
    winner: true,
    winnerColor: isUpset ? COLORS.gold : COLORS.blood,
  });
  root.add(right);

  root.add(inkText(scene, cx, silY - 8, "VS", { size: 7, color: COLORS.inkSoft, align: "center" }));

  // Winner stamp.
  const stampPad = scene.add
    .rectangle(cx, silY + 78, isUpset ? 160 : 120, 40, COLORS.paperShadow, 0.95)
    .setStrokeStyle(3, isUpset ? COLORS.gold : COLORS.blood, 1)
    .setAngle(-8);
  root.add(stampPad);
  const stampLabel = inkText(scene, cx, silY + 72, stamp, {
    size: 8,
    color: isUpset ? COLORS.gold : COLORS.blood,
    align: "center",
  });
  stampLabel.setAngle(-8);
  root.add(stampLabel);

  const sub = posterSubtitle(opts.winner, opts.loser).toUpperCase();
  root.add(
    inkText(scene, cx, silY + 112, sub.slice(0, 28), {
      size: 4,
      color: COLORS.inkSoft,
      align: "center",
    })
  );

  // Names under silhouettes (glyph-safe slice).
  root.add(
    inkText(scene, cx - 90, silY + 48, (opts.loser.nickname ?? "INK").slice(0, 10).toUpperCase(), {
      size: 3.5,
      color: COLORS.inkSoft,
      align: "center",
    })
  );
  root.add(
    inkText(scene, cx + 90, silY + 48, (opts.winner.nickname ?? "INK").slice(0, 10).toUpperCase(), {
      size: 3.5,
      color: COLORS.ink,
      align: "center",
    })
  );

  const copyY = opts.onWatch ? y + panelH / 2 - 100 : y + panelH / 2 - 56;
  const copyBg = scene.add
    .rectangle(cx, copyY, 280, 48, COLORS.ink, 1)
    .setStrokeStyle(3, COLORS.ink, 1)
    .setInteractive({ useHandCursor: true });
  root.add(copyBg);
  root.add(inkText(scene, cx, copyY - 3, "POST RESULT", { size: 5, color: COLORS.paper, align: "center" }));

  const shareText = buildPosterCopy({ winner: opts.winner, loser: opts.loser });
  let copyBusy = false;
  copyBg.on("pointerdown", () => {
    if (copyBusy) return;
    copyBusy = true;
    void shareToFeedOrClipboard(shareText, async (text) => {
      const res = await api.share(text);
      if (isApiError(res)) return { ok: false };
      return { ok: true, commentId: res.commentId };
    }).then((status) => {
      copyBusy = false;
      stampThud();
      inkSplashBurst(scene, cx, copyY, 8, COLORS.blood);
      const msg =
        status === "posted"
          ? "POSTED TO COMMENTS"
          : status === "copied"
            ? "COPIED - PASTE IN COMMENTS"
            : "SHARE FAILED";
      const flash = inkText(scene, cx, copyY + 36, msg, {
        size: 3.5,
        color: status === "failed" ? COLORS.inkSoft : COLORS.blood,
        align: "center",
      });
      root.add(flash);
      scene.time.delayedCall(1600, () => flash.destroy());
    });
  });

  if (opts.onWatch) {
    const watchY = y + panelH / 2 - 44;
    const watchBg = scene.add
      .rectangle(cx, watchY, 280, 44, COLORS.paperShadow, 1)
      .setStrokeStyle(3, COLORS.ink, 1)
      .setInteractive({ useHandCursor: true });
    root.add(watchBg);
    root.add(inkText(scene, cx, watchY - 3, "WATCH REPLAY", { size: 5, color: COLORS.ink, align: "center" }));
    watchBg.on("pointerdown", () => {
      opts.onWatch?.();
    });
  }

  // Entrance punch.
  root.setAlpha(0).setScale(0.92);
  scene.tweens.add({
    targets: root,
    alpha: 1,
    scale: 1,
    duration: 320,
    ease: "Back.easeOut",
    onStart: () => {
      stampThud();
      inkSplashBurst(scene, cx + 90, silY, 12, isUpset ? COLORS.gold : COLORS.blood);
    },
  });
  scene.tweens.add({
    targets: stampPad,
    angle: -2,
    duration: 400,
    delay: 120,
    ease: "Back.easeOut",
  });
  scene.tweens.add({
    targets: stampLabel,
    angle: -2,
    duration: 400,
    delay: 120,
    ease: "Back.easeOut",
  });

  // Tap veil to close if handler provided.
  if (opts.onClose) {
    veil.on("pointerdown", () => opts.onClose?.());
  }

  const destroy = (): void => {
    root.destroy(true);
  };
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, destroy);

  return { destroy };
}
