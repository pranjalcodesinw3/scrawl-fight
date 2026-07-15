/**
 * SCRAWL BRAWL — headless sumo-push fight sim entry (spec §6).
 *
 * Authority path for nightly bracket resolution. Core loop lives in
 * shared/fightSim.ts so the client live Phaser Matter re-sim can share the
 * same forces, stamina, crit RNG, body construction, and ringout rules.
 *
 * Clients may re-run the fight for spectacle; packed keyframes remain the
 * authoritative trajectory for pure-lerp fallback playback.
 */
export { simulateFight, fightSeedFromMatchId } from "../../shared/fightSim";
