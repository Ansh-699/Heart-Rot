// Browser integration tests run the real program in an offline Surfpool SVM.
// Requires Node 24, Chrome, Playwright (or PW_HOME), solana CLI, surfpool, and
// a compiled target/deploy/heartrot.so. Only ephemeral wallets on loopback are used.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire, registerHooks } from 'node:module';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { createKeyPairSignerFromBytes, getAddressEncoder, getBase58Encoder, getProgramDerivedAddress } from '@solana/kit';
import { launchQuiet } from './spike/launch.mjs';

registerHooks({ resolve(specifier, context, next) {
  try { return next(specifier, context); }
  catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.') && !/\.[a-z0-9]+$/i.test(specifier))
      return next(specifier + '.ts', context);
    throw error;
  }
} });
const { ARENA, BOSS, PLAYERS, BOSS_SPAWN, N_PARTS, PHASE_FIGHTING, PHASE_LOBBY, PHASE_MUSTERING, SLOT_MS, ZONE_ARENA, ZONE_OSSUARY,
  claimSeat, createRpc, confirmSignature, decodePlayers, decodeBoss, sendInstructions, u64le } = await import('@heartrot/client');
const { identityFromGuest } = await import('../worker/src/auth.ts');
const require = createRequire(process.env.PW_HOME ? resolve(process.env.PW_HOME, 'package.json') : import.meta.url);
const exec = promisify(execFile);
const binary = fileURLToPath(new URL('../target/deploy/heartrot.so', import.meta.url));

export async function openBrowser() {
  const headed = process.env.HEADED === '1';
  return launchQuiet(require('playwright').chromium, { headless: !headed, args: headed ? ['--ozone-platform=x11'] : [] });
}

export async function waitFor(check, label, timeout = 12000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(80);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}

async function port() {
  const server = createServer();
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const value = server.address().port;
  await new Promise((ok) => server.close(ok));
  return value;
}

function header(layout, bump) {
  const bytes = Buffer.alloc(layout.size);
  bytes[layout.offsets.discriminator] = layout.discriminator;
  bytes[layout.offsets.version] = 1;
  bytes[layout.offsets.bump] = bump;
  return bytes;
}

export async function startSandbox({ partHp = 400, coreHp = 700, expedition = false, binaryPath = binary } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'heartrot-browser-svm-'));
  let processHandle;
  let router;
  async function close() {
    if (router) await new Promise(resolve => router.close(resolve));
    if (processHandle?.pid && processHandle.exitCode == null && processHandle.signalCode == null) {
      const exited = new Promise((ok) => processHandle.once('exit', ok));
      processHandle.kill('SIGTERM');
      await exited;
    }
    await rm(dir, { force: true, recursive: true });
  }

  try {
    const [payerPath, programPath] = await Promise.all(['payer', 'program'].map(async (name) => {
      const path = join(dir, name + '.json');
      await exec('solana-keygen', ['new', '--no-bip39-passphrase', '--silent', '-o', path]);
      return path;
    }));
    const signer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(await readFile(payerPath, 'utf8'))));
    const programId = (await exec('solana-keygen', ['pubkey', programPath])).stdout.trim();
    const [httpPort, wsPort, studioPort] = await Promise.all([port(), port(), port()]);
    const endpoint = 'http://127.0.0.1:' + httpPort;
    const socket = 'ws://127.0.0.1:' + wsPort;
    processHandle = spawn('surfpool', ['start', '--offline', '--no-deploy', '--no-tui', '--no-studio', '--yes',
      '--host', '127.0.0.1', '--port', String(httpPort), '--ws-port', String(wsPort), '--studio-port', String(studioPort),
      '--slot-time', String(SLOT_MS), '--airdrop-keypair-path', payerPath], { cwd: dir, stdio: 'ignore' });
    let startError;
    processHandle.once('error', (error) => { startError = error; });
    async function rpc(method, params = []) {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const { result, error } = await response.json();
      if (error) throw new Error(method + ' ' + JSON.stringify(error));
      return result;
    }
    const identity = await waitFor(async () => {
      if (startError) throw startError;
      return (await rpc('getIdentity').catch(() => null))?.identity;
    }, 'offline validator');
    const sha256 = createHash('sha256').update(await readFile(binaryPath)).digest('hex');
    // Suppress CLI key-recovery output even on failure. Both keypairs belong to this run.
    await exec('solana', ['program', 'deploy', binaryPath, '--url', endpoint, '--keypair', payerPath,
      '--program-id', programPath, '--use-rpc']).catch(({ code }) => { throw new Error('Local SBF deploy failed, exit ' + code); });

    const addresses = getAddressEncoder();
    const pda = (seeds) => getProgramDerivedAddress({ programAddress: programId, seeds });
    const arenaId = 1n;
    const [arena, arenaBump] = await pda(['arena', u64le(arenaId)]);
    const [[boss, bossBump], [players, playerBump]] = await Promise.all(['boss', 'players'].map(name => pda([name, addresses.encode(arena)])));
    async function write(key, bytes) {
      await rpc('surfnet_setAccount', [key, { lamports: 20_000_000, owner: programId, executable: false, data: bytes.toString('hex') }]);
    }
    async function read(key) {
      const { value } = await rpc('getAccountInfo', [key, { encoding: 'base64', commitment: 'processed' }]);
      assert(value && value.owner === programId, 'missing program-owned account ' + key);
      return Buffer.from(value.data[0], 'base64');
    }
    async function edit(key, change) {
      const bytes = await read(key);
      change(bytes);
      await write(key, bytes);
    }
    const a = header(ARENA, arenaBump);
    const o = ARENA.offsets;
    a[o.phase] = expedition ? PHASE_LOBBY : PHASE_FIGHTING;
    a[o.raid_size] = expedition ? 0 : 2;
    a[o.raid_combat_version] = expedition ? 2 : 1;
    a.writeBigUInt64LE(arenaId, o.arena_id);
    a.writeUInt16LE(1, o.incarnation);
    a.writeUInt32LE(100, o.tick);
    a.writeUInt32LE(expedition ? 0 : 3600, o.enrage_at_tick);
    a.set(addresses.encode(signer.address), o.crank_authority);
    a.set(addresses.encode(identity), o.validator_identity);
    const b = header(BOSS, bossBump);
    const bo = BOSS.offsets;
    b.writeInt16LE(BOSS_SPAWN[0], bo.x);
    b.writeInt16LE(BOSS_SPAWN[1], bo.y);
    b.writeUInt16LE(coreHp, bo.core_hp);
    b.writeUInt16LE(coreHp, bo.core_hp_max);
    for (let i = 0; i < N_PARTS; i++) {
      const hp = Array.isArray(partHp) ? partHp[i] : partHp;
      assert(Number.isInteger(hp) && hp > 0);
      b.writeUInt16LE(hp, bo.parts + 2 * i);
      b.writeUInt16LE(hp, bo.parts_max + 2 * i);
    }
    await Promise.all([write(arena, a), write(boss, b), write(players, header(PLAYERS, playerBump))]);

    let routerEndpoint;
    if (expedition) {
      // Surfpool supplies the real SVM accounts. This endpoint supplies only the
      // MagicBlock routing record needed for the production Worker reconnect check.
      router = createHttpServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const { id, method, params } = JSON.parse(Buffer.concat(chunks));
        assert.equal(method, 'getDelegationStatus');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result: {
          isDelegated: params[0] === arena, fqdn: endpoint, delegationRecord: { authority: identity, owner: programId },
        } }));
      });
      await new Promise(ok => router.listen(0, '127.0.0.1', ok));
      routerEndpoint = 'http://127.0.0.1:' + router.address().port;
    }
    const kitRpc = createRpc(endpoint);
    const errors = [];
    const sessions = [];
    async function connect(page, appUrl) {
      const origin = new URL(appUrl).origin;
      assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'use a locally served build');
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('https://devnet-as.magicblock.app/**', async route => {
        const { id, method } = route.request().postDataJSON();
        assert.equal(method, 'getHealth');
        await route.fulfill({ json: { jsonrpc: '2.0', id, result: await rpc('getHealth') } });
      });
      await page.route(origin + '/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        try {
          if (path === '/api/session/init') {
            const request = route.request().postDataJSON();
            const identityBytes = await identityFromGuest(request.guest);
            assert.equal(request.guest.pubkey, request.sessionPubkey);
            const session = request.sessionPubkey;
            const returning = sessions.indexOf(session);
            if (expedition && returning >= 0) {
              assert(request.resume, 'rejoining client omitted its arena and incarnation');
              const { resumeSeat } = await import('../worker/src/routes.ts');
              const ctx = { env: { ROUTER_ENDPOINT: routerEndpoint }, programId, validatorIdentity: identity };
              const wrongIdentity = Uint8Array.from(identityBytes);
              wrongIdentity[0] ^= 1;
              assert.equal(await resumeSeat(ctx, request.resume, wrongIdentity, session), null);
              assert.equal(await resumeSeat(ctx, { ...request.resume, incarnation: request.resume.incarnation + 1 }, identityBytes, session), null);
              const response = await resumeSeat(ctx, request.resume, identityBytes, session);
              assert(response, 'Worker did not recognize the signed returning seat');
              const resumed = await response.json();
              return await route.fulfill({ json: { ...resumed, routerEndpoint: socket.replace(/^ws/, 'http') } });
            }
            const seat = returning >= 0 ? returning : sessions.length;
            await rpc('requestAirdrop', [session, 200_000_000]);
            const ix = claimSeat({ programId, arena, players, treasury: signer.address, seat, skinId: request.skinId,
              class: request.classId, sessionPubkey: session, identity: identityBytes });
            const signature = await sendInstructions(kitRpc, signer, [ix]);
            await confirmSignature(kitRpc, signature);
            if (returning < 0) sessions.push(session);
            return await route.fulfill({ json: { seat, arenaId: String(arenaId), incarnation: 1, arenaPda: arena,
              bossPda: boss, playersPda: players, programId, erEndpoint: endpoint, routerEndpoint: socket.replace(/^ws/, 'http'),
              validatorIdentity: identity, tickMs: 120 } });
          }
          if (expedition && path === '/api/match/start') {
            const roster = decodePlayers(await read(players));
            assert(roster.slots.some(s => s.zone === ZONE_OSSUARY), 'muster requested before entry');
            // The offline validator has no Hydra scheduler. Seed only its arming writes.
            await edit(arena, bytes => {
              if (bytes[o.phase] === PHASE_LOBBY) {
                bytes[o.phase] = PHASE_MUSTERING;
                bytes.writeUInt32LE(bytes.readUInt32LE(o.tick) + 900, o.enrage_at_tick);
              }
            });
            return await route.fulfill({ json: { phase: 'mustering' } });
          }
          // Surfpool does not run a MagicBlock settlement worker. Leave the match pending.
          if (path === '/api/match/settle') return await route.fulfill({ json: { committed: false, retryAfterMs: 2000 } });
          if (path === '/api/faucet/status') {
            const { value } = await rpc('getBalance', [signer.address]);
            return await route.fulfill({ json: { treasuryLamports: String(value), estimatedMatches: 0 } });
          }
          if (path === '/api/leaderboard') return await route.fulfill({ json: { total: 1, rows: [
            { rank: 1, raider: 'Test Knight', damage: 42, outcome: 1, survived: true, incarnation: 1, arenaId: '1' }] } });
          return await route.fulfill({ status: 404, json: { error: 'unsupported_fixture_route' } });
        } catch (error) {
          errors.push(String(error));
          await route.fulfill({ status: 500, json: { error: String(error) } });
        }
      });
    }
    const slot = async (seat) => decodePlayers(await read(players)).slots[seat];
    const bossState = async () => decodeBoss(await read(boss));
    async function advanceTicks(amount = 10) {
      let tick;
      await edit(arena, bytes => {
        tick = bytes.readUInt32LE(o.tick) + amount;
        bytes.writeUInt32LE(tick, o.tick);
      });
      return tick;
    }
    async function transactions(seat) {
      const signatures = await rpc('getSignaturesForAddress', [sessions[seat], { limit: 100, commitment: 'confirmed' }]);
      const accepted = await Promise.all(signatures.filter(tx => !tx.err).map(async tx => {
        const result = await rpc('getTransaction', [tx.signature, { encoding: 'json', maxSupportedTransactionVersion: 0 }]);
        if (!result || result.meta.err || result.transaction.message.accountKeys[0] !== sessions[seat]) return [];
        const { accountKeys, instructions } = result.transaction.message;
        return instructions.filter(ix => accountKeys[ix.programIdIndex] === programId)
          .map(ix => ({ signature: tx.signature, data: [...getBase58Encoder().encode(ix.data)] }));
      }));
      return accepted.flat();
    }
    return { programId, sha256, connect, slot, bossState, advanceTicks, transactions, sessions, errors, close,
      fixture: { read, edit, rpc, kitRpc, endpoint, signer, arena, players, boss } };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function joinGuest(page, appUrl, sandbox, seat) {
  await sandbox.connect(page, appUrl);
  const url = new URL(appUrl);
  url.searchParams.set('mode', 'raid');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Play as guest' }).click();
  await page.getByRole('meter', { name: 'your health' }).waitFor();
  assert((await sandbox.slot(seat)).occupied);
}

export async function enterWestGate(page, sandbox, seat) {
  await page.keyboard.down('ArrowUp');
  try {
    await waitFor(async () => (await sandbox.slot(seat)).zone === ZONE_ARENA, 'signed west gate entry for seat ' + seat);
  } finally { await page.keyboard.up('ArrowUp'); }
  await page.getByRole('meter', { name: 'boss health' }).waitFor();
}
