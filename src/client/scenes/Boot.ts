/**
 * SCRAWL BRAWL — BootScene: preload rich art, build the procedural ink/paper
 * texture atlas, hydrate from GET /api/init, then hand off.
 * Cold open: undrawn players skip Home menu and land in Draw (critic fix).
 */
import * as Phaser from "phaser";
import { ART, buildTextures } from "../lib/textures";
import { api } from "../lib/net";
import type { HomeData } from "./Home";

export class Boot extends Phaser.Scene {
  constructor() {
    super("Boot");
  }

  preload(): void {
    // Rich art identity (public/assets). Safe if missing: scenes fall back.
    this.load.image(ART.bg, "assets/art/bg-rich.png");
    this.load.image(ART.logo, "assets/logo.png");
    this.load.image(ART.inkSheet, "assets/art/ink-sheet.png");
  }

  async create(): Promise<void> {
    buildTextures(this);

    let data: HomeData = {
      username: null,
      hasSubmittedToday: false,
      rosterSize: 0,
    };
    try {
      const init = await api.init();
      data = {
        username: init.username,
        hasSubmittedToday: init.hasSubmittedToday,
        rosterSize: init.rosterSize,
        ...(init.champion ? { champion: init.champion } : {}),
        ...(init.latestBracketDate ? { latestBracketDate: init.latestBracketDate } : {}),
      };
    } catch (err) {
      console.error("[Boot] init failed:", err);
    }

    // First-timers: finger already drawing, not reading trash talk on Home.
    // Pass champion so same-session spar after submit is available day one.
    if (!data.hasSubmittedToday) {
      this.scene.start("Draw", {
        username: data.username,
        ...(data.champion ? { champion: data.champion } : {}),
      });
      return;
    }

    this.scene.start("Home", data);
  }
}
