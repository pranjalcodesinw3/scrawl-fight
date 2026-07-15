# SCRAWL BRAWL

**Draw a fighter. Its ink becomes its physics body. It brawls in tonight's tournament.**

Devvit package name: **`scrawl-brawl-game`**

User-drawn outlines become Matter bodies (`fromVertices` + poly-decomp). Nightly brackets run headless on the server; the client **re-simulates** the same seeded fight in Phaser Matter for live playback, with lerp fallback if live init fails.

## Play loop

1. **Draw** a champion on the paper canvas (stroke limits enforced).
2. Server traces ink → collider vertices + stats (mass, reach, stamina, crit).
3. Fighter enters **tonight's roster**.
4. **Nightly job** runs the bracket (sumo-push physics).
5. Morning: browse rounds, tap matches, watch **live Matter** (or packed replay) and trash-talk in comments.

## Stack

| Layer | Tech |
|-------|------|
| Client | Phaser 4.2 scenes, optional Matter live re-sim, DOM draw overlay |
| Server | Hono, Redis, headless Matter brawl, nightly scheduler |
| Shared | `fightSim.ts` used by server and client for deterministic ticks |

## Setup

```bash
cd apps/scrawl-brawl
npm install
npx devvit login
```

Node **>= 22.2** required.

## Develop and deploy

```bash
npm run type-check
npm run build
npm run test:brawl
npm run dev
npx devvit upload
```

## Project layout

```
src/
  client/
    scenes/         # Boot, Home, Draw, Bracket, Replay
    lib/            # canvas draw surface, fighterInk, liveFight, replayPlayer, textures, inkSfx
  server/
    core/           # brawlSim re-export, nightlyJob, redis, moderation
    routes/
  shared/
    fightSim.ts     # shared Matter fight core
    trace.ts        # marching squares / simplify pipeline
    replayCodec.ts
public/assets/      # paper bg, logo, ink sheet flourishes
tools/test-brawl.ts
```

## Phaser and physics

- **Authority:** server `simulateFight` packs frames for storage and results
- **Spectacle:** client `LiveMatterFight` re-runs with the same seed and fighter verts
- **Draw celebration:** short mini-spar Matter bounce after submit
- UI scenes stay ink-on-paper (bracket silhouettes, stamp fanfare)

## Tests

```bash
npm run test:brawl
npm run type-check
npm run lint
```

## Spec

[../../specs/SCRAWL-BRAWL-SPEC.md](../../specs/SCRAWL-BRAWL-SPEC.md)

## Commands

| Script | Description |
|--------|-------------|
| `npm run build` | Vite build |
| `npm run type-check` | TypeScript |
| `npm run test:brawl` | Fight sim / codec tests |
| `npm run dev` | Playtest |
| `npm run deploy` | Upload path (see package.json) |
| `npm run launch` | Deploy + publish |

## License

BSD-3-Clause. Scaffolded from the official Devvit Phaser template.
