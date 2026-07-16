# Scroll Fighter

**Draw a fighter. Its ink becomes its body. It brawls tonight.**

Scroll Fighter turns a finger doodle into a live combatant on Reddit. Your outline is traced into a Matter polygon. Mass and reach become fight stats. Submit once a day, spar the champion immediately, grudge a friend by username, and enter tonight's bracket. Morning: the champion owns the feed.

## Why it hits

- **UGC that actually fights.** The drawing is not a sticker. It is the collider.
- **Instant payoff.** After submit you can spar the defending champ in the same session.
- **Real multipath.** Grudge match loads another player's ink. Live Matter on both sides.
- **Nightly tournament.** Server runs the bracket. Seed fighters keep empty nights alive.
- **Feed-native glory.** Champion ink shows up on the post. Your doodle becomes content.

## The loop

1. Open the post. Draw in pure ink. Watch mass and reach update live.
2. Submit. Get an instant spar against the champ or jump into a grudge.
3. Enter the roster for tonight.
4. Night job runs the tree. Morning: browse rounds, watch fights, talk trash in comments.
5. Come back tomorrow. Defend the throne or dethrone someone else.

## Built with

| Layer | Tech |
|-------|------|
| Client | Phaser 4 scenes, Matter live re-sim, DOM draw surface |
| Server | Hono, Redis, headless fight sim, nightly scheduler |
| Shared | Deterministic `fightSim`, trace pipeline, replay codec |

## Run it

```bash
npm install
npx devvit login
npm run type-check
npm run test:brawl
npm run build
npm run dev
npx devvit upload
```

Node **>= 22.2**. Package name on Devvit: **`scrawl-fight`**.

## Commands

| Command | What it does |
|---------|----------------|
| `npm run build` | Vite production build |
| `npm run type-check` | TypeScript project build |
| `npm run test:brawl` | Trace + fight determinism tests |
| `npm run dev` | Devvit playtest |
| `npm run deploy` | Upload path |
| `npm run launch` | Deploy then publish |

## License

BSD-3-Clause.
