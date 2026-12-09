# HEARTROT

A pixel-art co-op dungeon raid on Solana devnet. Up to 20 archers share one arena. The first player through a gate selects Easy, Medium or Hard for the party. Watch which hand rises before a slam. Break the thorn clusters to thin the volleys, then shoot the ruby heart when its brass shutters draw apart.

![Two archers fighting Heartrot in the dungeon](docs/art/shipped/coop-raid.webp)

[Watch the 1080p co-op raid with game audio](docs/art/shipped/raid-motion.mp4) · [See the archery range](docs/art/shipped/archery-range.webp)

## Play

[Play Heartrot on Solana devnet](https://heartrot.ansht.workers.dev/)

Select **Enter raid**, choose a marker, then play as a guest or sign in with a wallet. Both paths create a session key for gameplay. Walk north to the three difficulty gates, east to the keep, west to the secret chamber or down the south stair to the archery range.

| Action | Keyboard |
| --- | --- |
| Move | WASD or arrows |
| Shoot | Tap Space |
| Charge a shot or piercing super beam | Stand still, hold Space, release |
| Dodge | Shift |
| Cast Heartburst at full charge | Q |
| Inspect your signed transactions | Backtick, then select a signature |

Beyond the difficulty gates lies the **Flooded Ossuary**. The party shares a 210-second clock across the Ossuary and Forge. From anywhere on the south bank, fire twice. Each shot auto-aims at the nearest intact chain lock. The sentries mark a lane before firing down it. Both locks lower one shared bridge. Cross the bridge to enter the **Drowned Forge**. Interrupt the bell-ringer before it summons guards. Bait the shieldbearer into a bash and shoot during recovery or approach from its flank. Once the Forge clears, its north gate starts the three-second boss entrance.

Each raider may take one run relic. **Glass Fletching** splits a charged boss shot into two half-damage branches after contact. **Emberstep** leaves a damaging trail behind a dodge. The party shares a rescue lantern. Stand beside it for two uninterrupted seconds to return a fallen ally at half health. A solo raider can prime it in the Forge before the boss fight.

The **Weekly descent** uses UTC Monday boundaries. All parties in the same week get the same floor order, enemy layout and boss damage modifier. Solo and party clears rank separately. Open the lobby trophy wall to inspect qualifying clears and follow a trophy back to its finalized devnet receipt.

The first boss shot follows the line directly beneath the exposed heart. **Medium** adds a breakable chain saw with a quarter-circle sweep. **Hard** adds a harpoon that pulls archers caught in its marked lane. Shoot a weapon during its wind-up to break it and cancel the attack. A detached saw can sever a thorn cluster, and a pillar catch jams the harpoon for its next attack. In new raids the detached saw rolls across the boss and cuts the far thorn cluster. On Hard, line up behind either blue-banded pillar before the harpoon locks its aim. The hook catches the stone and the winch skips its next harpoon attack. Movement, locks, weapon health, damage and encounter timing are validated by the program. The browser animates the resulting account state.

The charged beam, movement and bow shots also work in older raids. In an arena running the upgraded rules, consecutive hits and well-timed dodges charge Heartburst. Its shockwave damages nearby boss parts, clears nearby projectiles and can finish the exposed core. Breaking boss parts unlocks blessings for contributing players. Fletching raises arrow damage, Vitality raises health and Resonance strengthens the next bursts. The HUD reads these values from each player's seat. When a shot lands, the damage number comes from the change in that archer’s recorded damage. Both players see the boss shed the same broken parts.

## What goes on chain

The Pinocchio program owns the arena, the boss and a roster of up to 20 seats. The Worker creates and delegates them to a MagicBlock Ephemeral Rollup. MagicBlock Hydra schedules the boss tick at a target interval of 100 ms. The program checks that the tick came from the scheduler assigned to that arena. The browser signs movement, shots, gates and combat actions with a session key and submits them directly to the rollup. It predicts motion between account updates and renders animation at the display's refresh rate.

At settlement, the program cancels the crank and commits all three accounts back to Solana devnet. The Worker waits for the accounts to return before writing the result to the leaderboard. Session keys, sound and graphical effects live in the browser. The underlying design and rules are documented in [the architecture](docs/architecture/01-architecture.md) and [the game design spec](docs/architecture/00-game-design-spec.md).

### Four constraints that shape everything

These came out of research and are not negotiable at the code level:

1. **~38 total account keys per ER transaction.** The ER rejects `program_id_index >= 38`
   unconditionally, and program ids sort last, so for a write-heavy transaction that is a
   ceiling on *all* accounts. Hence ~4 fat accounts, not many small ones.
2. **No address lookup tables.** The ER rejects v0 transactions carrying them, with no
   feature flag. There is no escape hatch from constraint 1.
3. **Each raid has one authenticated boss clock.** Each arena sponsors its own Hydra crank and
   verifies its address before advancing the fight. Settlement closes the crank and
   returns the rent to the arena.
4. **ER fees are zero, so fees rate-limit nothing.** Any keypair can flood the ER for free.
   Rate limiting lives in the program as tick counters, and Pinocchio validates nothing
   automatically — every owner, signer, PDA and discriminator check is hand-written.

---

## Layout

```
programs/heartrot/   native Pinocchio program — all game state and logic
packages/client/     hand-written TypeScript SDK (no IDL: Pinocchio emits none)
app/                 Vite + React SPA, built to app/dist
worker/              Cloudflare Worker for enrollment, lifecycle, treasury and leaderboard
tools/               px2svg.py and friends — sprite → SVG rig, build-time only
docs/                architecture (read first) and research
assets/sprites/      source pixel art
```

## Build and run

### Prerequisites

Node 24, pnpm 10 and the Solana CLI with `cargo build-sbf` are required for a full build. Rust uses the repository's pinned host toolchain.

```sh
pnpm install --frozen-lockfile
cp .env.example worker/.dev.vars
cp app/.env.example app/.env
```

Set the Worker secrets in `worker/.dev.vars` and the matching public Privy ID in `app/.env` to enable wallet sign-in. A guest-only frontend build can leave the public ID empty. Both builds require the Worker and validator connections to play.

```sh
pnpm dev              # Vite plus local Worker, /api proxied to port 8787
pnpm build            # Static frontend in app/dist
pnpm typecheck
pnpm program:test
pnpm program:lint
HEARTROT_TREASURY="$(solana address -k /path/to/test-treasury.json)" pnpm program:build
```

The SBF build embeds the public key of the treasury allowed to open matches. `worker/wrangler.jsonc` contains the public program ID and RPC routing. Deploy the program and matching frontend/Worker together when releasing new instructions. `pnpm ship` builds and publishes the Worker and frontend.

## Verification

The browser tests start an offline Surfpool validator, load the compiled SBF program and use two independent guest sessions. They seed the encounter and supply the tick clock. All player inputs still go through the frontend signer, and the tests inspect transaction receipts and account state.

The range test holds back a submission and checks that both clients register the practice hit after the signed shot reaches the validator. Run the browser tests against a local frontend with Chrome and Playwright installed.

```sh
PW_HOME=/path/to/playwright-project node scripts/dungeon-e2e.mjs http://127.0.0.1:5173
PW_HOME=/path/to/playwright-project node scripts/range-e2e.mjs http://127.0.0.1:5173
PW_HOME=/path/to/playwright-project node scripts/dungeon-frames.mjs http://127.0.0.1:5173
```

Set `HEADED=1` on X11 for an offscreen hardware frame measurement. The report includes the viewport, raster resolution, sustained FPS and frame-time percentiles.
