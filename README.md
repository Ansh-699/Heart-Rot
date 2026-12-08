# HEARTROT

A pixel-art dungeon RPG with a three-floor solo campaign and a co-op boss raid on Solana devnet.

![An archer casts Heartburst in the Heart Vault](docs/art/shipped/dungeon-descent.webp)

[Watch the five-second boss fight clip (1080p60)](docs/art/shipped/heartburst.mp4)

## Solo descent

Enter the Ossuary as an archer. Break the bone sentinels, recover the seal in the Drowned Chapel and face the Undying Heart in the Heart Vault. At each open gate, choose Fletching for stronger arrows, Vitality for more health, or Resonance for a stronger Heartburst and a head start on charge. Reaching the next floor saves your gifts and checkpoint in the browser on this device.

| Action | Keyboard |
| --- | --- |
| Move | WASD or arrow keys |
| Fire at the nearest enemy | Hold Space |
| Dodge | Shift |
| Cast Heartburst at full charge | Q |
| Use an altar or gate | E |
| Pause | Escape |

Land consecutive arrows or dodge just as an attack connects to fill the Heartburst meter. At full charge the pulse hits nearby enemies and clears incoming bolts. Touchscreens have a movement pad and a tappable Heartburst slot next to vitality. The solo campaign runs locally in the browser and needs no wallet, Worker, or chain connection.

## Co-op raid

10–20 players drop into one dungeon arena and fight a single boss in real time. The boss is
not a health bar — it is a fused amalgam whose **parts** are its health. Break the thorn
clusters and the incoming volleys thin out; break the heads and the melee pressure drops.
Once the shell falls below 35% the torso vents and the human core underneath becomes
damageable. Kill it and it respawns as a harder *incarnation*. Movement, shots, bullets,
health and boss state all live on-chain. Nobody sees a wallet popup during play.

Full rules: [`docs/architecture/00-game-design-spec.md`](docs/architecture/00-game-design-spec.md).

---

## Architecture in a paragraph

One native **Pinocchio** program, `heartrot`, owns every piece of game state and is deployed
to the devnet base layer. At match start the treasury allocates an `ArenaState` account plus
20 seat-indexed `Player` accounts and **delegates** all of them to a MagicBlock Ephemeral
Rollup (`devnet-as`), where transactions are free and blocks are 50 ms. A **crank** — a row
in the ER validator's own scheduler, signed and paid by the validator — calls `boss_tick`
every 400 ms: it advances the bullet pool, resolves collisions, respawns the dead, and picks
the boss's target. Players sign gameplay with a non-extractable WebCrypto session key held
in IndexedDB, submitting straight to the ER; the browser predicts locally and reconciles
against a sequence number, because real move-to-confirm latency from India is ~136–196 ms,
not the 10 ms the marketing number suggests. When the fight ends, `settle()` cancels the
crank, commits and undelegates all 21 accounts back to base layer, and an idempotent
`write_leaderboard` records the run. The frontend is a Vite + React SPA served as free
static assets from Cloudflare, and a single TypeScript Worker handles four cold-path routes
under `/api/*` — onboarding, match start, settle, treasury health. `run_worker_first`
restricts the Worker to exactly that prefix, so "gameplay never touches the backend" is
enforced by the platform rather than by discipline.

The reasoning, the rejected alternatives and the 17 settled decisions are in
[`docs/architecture/`](docs/architecture/). Read `01-architecture.md` first, then
`03-risks-and-build-order.md`. Per-subsystem research lives in `docs/research/`.

### Four constraints that shape everything

These came out of research and are not negotiable at the code level:

1. **~38 total account keys per ER transaction.** The ER rejects `program_id_index >= 38`
   unconditionally, and program ids sort last, so for a write-heavy transaction that is a
   ceiling on *all* accounts. Hence ~4 fat accounts, not many small ones.
2. **No address lookup tables.** The ER rejects v0 transactions carrying them, with no
   feature flag. There is no escape hatch from constraint 1.
3. **A crank gets 400,000 CU, carries no writable signer, and cannot re-arm itself.**
   Iterations are scheduled for the whole match up front, `task_id` is a wide random `i64`
   (the namespace is validator-global and collisions fail *silently*), and `boss_tick` must
   return `Ok` on every unexpected state — ten consecutive errors kill the match permanently.
4. **ER fees are zero, so fees rate-limit nothing.** Any keypair can flood the ER for free.
   Rate limiting lives in the program as tick counters, and Pinocchio validates nothing
   automatically — every owner, signer, PDA and discriminator check is hand-written.

---

## Layout

```
programs/heartrot/   native Pinocchio program — all game state and logic
packages/client/     hand-written TypeScript SDK (no IDL: Pinocchio emits none)
app/                 Vite + React SPA, built to app/dist
worker/              Cloudflare Worker, 4 routes under /api/*
tools/               px2svg.py and friends — sprite → SVG rig, build-time only
docs/                architecture (read first) and research
assets/sprites/      source pixel art
```

## Build and run

### Solo campaign

With Node 24 and pnpm 10 installed, run the following from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm --filter @heartrot/app dev
```

Open the Vite URL and select **Enter dungeon**. `pnpm build` creates the frontend in `app/dist`.

### Co-op prerequisites

Solana CLI with `cargo build-sbf` (verified against solana-cli 4.2.1 / platform-tools 1.54),
Rust via rustup (`rust-toolchain.toml` pins the host toolchain), Node 24 and pnpm 10.

### The on-chain half

```sh
pnpm program:build                  # cargo build-sbf -> target/deploy/heartrot.so
pnpm program:test                   # host-side unit tests
pnpm program:lint                   # clippy, warnings denied
solana program deploy target/deploy/heartrot.so --url devnet
```

Put the resulting program id into `PROGRAM_ID` in `worker/wrangler.jsonc`.

### Co-op frontend and Worker

```sh
pnpm install
cp .env.example worker/.dev.vars    # populate Worker secrets locally
cp app/.env.example app/.env        # set the matching public Privy ID for wallet sign-in
pnpm cf-types                       # generates worker/worker-configuration.d.ts (Env)
pnpm dev                            # vite on :5173 + wrangler on :8787, /api proxied
```

`pnpm typecheck` runs `tsc` across all three packages.

To ship:

```sh
pnpm ship                           # vite build, then wrangler deploy (assets + Worker)
```

It is called `ship`, not `deploy`, because `pnpm deploy` is a pnpm builtin and would shadow
the script. For the same reason, per-package invocations need an explicit `run`:
`pnpm --filter @heartrot/worker run deploy`.

Production secrets are not in any file — set them with
`pnpm --filter @heartrot/worker exec wrangler secret put <NAME>`. `.env.example` lists every
name.

---

## Verification

```sh
pnpm typecheck
node --test app/src/campaign/descent.test.mjs
pnpm program:test
```

The native campaign check requires Node 22.18 or later. The browser check uses Playwright and the repository’s headless Chrome launcher. With Vite running and Google Chrome installed, point `PW_HOME` at a project with Playwright installed.

```sh
PW_HOME=/path/to/playwright-project node scripts/dungeon-e2e.mjs http://127.0.0.1:5173
```

To sample frame pacing during live boss combat, run the same browser setup with the frame probe. It reports the viewport, actual effects-buffer size, measured FPS and frame-time percentiles. On Linux, `HEADED=1` uses the off-screen X11 window on the connected display.

```sh
PW_HOME=/path/to/playwright-project node scripts/dungeon-frames.mjs http://127.0.0.1:5173
```
