import { Boot } from './scenes/Boot';
import { Home } from './scenes/Home';
import { Draw } from './scenes/Draw';
import { Bracket } from './scenes/Bracket';
import { Replay } from './scenes/Replay';
import { Grudge } from './scenes/Grudge';
import * as Phaser from 'phaser';
import { AUTO, Game } from 'phaser';

const STAGE_W = 390;
const STAGE_H = 844;

// Portrait 390x844, no scroll (spec §2 platform constraints). Phaser renders
// at a fixed 1:1 logical size; #stage (game.css) is scaled+centered by the
// fitStage() helper below so the DOM drawing overlay (lib/canvas.ts) always
// stays in pixel-registration with the Phaser canvas underneath it.
//
// Matter is enabled globally (gravity 0,0 sumo ring) so Replay live re-sim and
// Draw mini-spar can use scene.matter. Live fights still step a private
// Matter.Engine for fixed-dt determinism; Phaser's world is available for
// lightweight demos.
const config: Phaser.Types.Core.GameConfig = {
  type: AUTO,
  parent: 'game-container',
  backgroundColor: '#f3e9d2',
  scale: {
    mode: Phaser.Scale.NONE,
    width: STAGE_W,
    height: STAGE_H,
  },
  physics: {
    default: 'matter',
    matter: {
      gravity: { x: 0, y: 0 },
      enableSleeping: false,
      // LiveFight owns its own Engine; keep Phaser world quiet by default.
    },
  },
  scene: [Boot, Home, Draw, Bracket, Replay, Grudge],
};

const StartGame = (parent: string) => {
  return new Game({ ...config, parent });
};

function fitStage(): void {
  const stage = document.getElementById('stage');
  if (!stage) return;
  const fit = Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H);
  stage.style.transform = `translate(-50%, -50%) scale(${fit})`;
}

document.addEventListener('DOMContentLoaded', () => {
  StartGame('game-container');
  fitStage();
  window.addEventListener('resize', fitStage);
  window.addEventListener('orientationchange', fitStage);
});
