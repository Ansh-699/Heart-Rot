// Node 24. Build Heartrot, then pass the official v0.2.2 hydra-ephemeral SBF:
// From https://github.com/magicblock-labs/hydra/tree/v0.2.2, run
// cargo build-sbf --manifest-path programs/hydra-ephemeral/Cargo.toml
// node scripts/boss-gear-validator.mjs /path/to/hydra_ephemeral.so
// Two local genesis snapshots begin at the same Hard attack. Only one raider
// interrupts the saw. A third snapshot starts a rescue in the Forge. All attack,
// movement and channel ticks execute through the official Hydra trigger.
import './raid-sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AccountRole, generateKeyPairSigner, getAddressEncoder, getProgramDerivedAddress } from '@solana/kit';
const { ARENA, BOSS, BOSS_SPAWN, BULLET, PLAYER_SLOT, PLAYERS, N_PARTS,
  HYDRA_PROGRAM_ID, PHASE_FIGHTING, PHASE_MUSTERING, ZONE_ARENA, ZONE_FORGE, TIER_HARD, u64le, decodeArena, decodePlayers,
  raidAction, shoot, createRpc, sendInstructions, confirmSignature } = await import('@heartrot/client');

const hydra = process.argv[2];
assert(hydra, 'Pass the hydra-ephemeral v0.2.2 program ELF path');
const heartrot = resolve('target/deploy/heartrot.so');
await Promise.all([access(hydra), access(heartrot)]);
const program = (await generateKeyPairSigner()).address;
const signer = await generateKeyPairSigner();
const sysvar = 'Sysvar1nstructions1111111111111111111111111';
const bytes = getAddressEncoder();
const key = (address) => bytes.encode(address);
const pda = (programAddress, seeds) => getProgramDerivedAddress({ programAddress, seeds });
const ro = (address) => ({ address, role: AccountRole.READONLY });
const rw = (address) => ({ address, role: AccountRole.WRITABLE });
const dir = await mkdtemp(join(tmpdir(), 'heartrot-gear-validator-'));
const accountsDir = join(dir, 'accounts');
await mkdir(accountsDir);

function header(layout, bump) {
  const data = Buffer.alloc(layout.size);
  data[layout.offsets.discriminator] = layout.discriminator;
  data[layout.offsets.version] = 1;
  data[layout.offsets.bump] = bump;
  return data;
}

async function account(pubkey, owner, data) {
  const json = { pubkey, account: { owner, data: [data.toString('base64'), 'base64'], executable: false,
    lamports: 20000000, rentEpoch: 0, space: data.length } };
  await writeFile(join(accountsDir, pubkey + '.json'), JSON.stringify(json));
}

async function raid(id, forge = false) {
  const [arena, aBump] = await pda(program, ['arena', u64le(id)]);
  const [boss, bBump] = await pda(program, ['boss', key(arena)]);
  const [players, pBump] = await pda(program, ['players', key(arena)]);
  const [crank, cBump] = await pda(HYDRA_PROGRAM_ID, ['crank', key(arena), key(arena)]);
  const a = header(ARENA, aBump), ao = ARENA.offsets;
  a[ao.phase] = PHASE_FIGHTING;
  a[ao.difficulty] = TIER_HARD;
  a[ao.raid_combat_version] = 3;
  a[ao.raid_size] = 1;
  a.writeBigUInt64LE(id, ao.arena_id);
  a.writeBigInt64LE(-1n, ao.crank_task_id);
  a.writeUInt32LE(1, ao.seat_occupied);
  a.writeUInt32LE(51, ao.tick);
  a.writeUInt32LE(3600, ao.enrage_at_tick);
  // The crank has frozen its left side. The next tick resolves the attack.
  const gear = (i, b) => { a[ao.bullets + i * BULLET.size + 7] = b; };
  gear(0, 40); gear(2, 104); gear(3, 1); gear(4, 2);

  const b = header(BOSS, bBump), bo = BOSS.offsets;
  b.writeInt16LE(BOSS_SPAWN[0], bo.x);
  b.writeInt16LE(BOSS_SPAWN[1], bo.y);
  b.writeUInt16LE(50000, bo.core_hp);
  b.writeUInt16LE(50000, bo.core_hp_max);
  b[bo.attack_timer] = 20;
  for (let i = 0; i < N_PARTS; i++) {
    b.writeUInt16LE(500, bo.parts + 2 * i);
    b.writeUInt16LE(500, bo.parts_max + 2 * i);
  }
  const p = header(PLAYERS, pBump), s = PLAYERS.offsets.slots, so = PLAYER_SLOT.offsets;
  p[s + so.zone] = ZONE_ARENA;
  p.writeInt16LE(376, s + so.x);
  p.writeInt16LE(440, s + so.y);
  p.writeUInt16LE(100, s + so.hp);
  p.writeUInt16LE(100, s + so.hp_max);
  p.set(key(signer.address), s + so.session_pubkey);

  if (forge) {
    a[ao.phase] = PHASE_MUSTERING;
    a[ao.raid_combat_version] = 4;
    a.writeUInt32LE(3, ao.seat_occupied);
    // A shieldbearer and bell-ringer are awake. The second raider is down.
    gear(40, 1);
    for (const [i, value] of [20, 22, 130, 4, 0, 40, 20, 100, 4, 0].entries()) gear(41 + i, value);
    gear(120, 2);
    p[s + so.zone] = ZONE_FORGE;
    p.writeInt16LE(512, s + so.x);
    p.writeInt16LE(480, s + so.y);
    const ally = s + PLAYER_SLOT.size;
    p[ally + so.zone] = ZONE_FORGE;
    p[ally + so.session_pubkey] = 7;
    p.writeUInt16LE(150, ally + so.hp_max);
  }

  // Hydra's stored template uses the instructions-sysvar wire layout. Its
  // Trigger processor verifies these four metas and tag 8 before Heartrot runs.
  const metas = [rw(arena), rw(boss), rw(players), ro(sysvar)];
  const region = Buffer.concat([Buffer.from([metas.length, 0]),
    ...metas.flatMap(({ address, role }) => [Buffer.from([role === AccountRole.WRITABLE ? 2 : 0]), key(address)]),
    key(program), Buffer.from([1, 0, 8])]);
  const c = Buffer.alloc(120 + region.length);
  c.set(key(arena)); c.set(key(arena), 32);
  c.writeBigUInt64LE(1n, 72); c.writeBigUInt64LE(forge ? 25n : 2n, 80);
  c.writeUInt16LE(region.length, 112); c[114] = cBump; c[119] = 1; c.set(region, 120);
  await Promise.all([account(arena, program, a), account(boss, program, b), account(players, program, p), account(crank, HYDRA_PROGRAM_ID, c)]);
  return { arena, players, boss, impact: [
    { programAddress: HYDRA_PROGRAM_ID, accounts: [rw(crank), { address: signer.address, role: AccountRole.WRITABLE_SIGNER }, ro(sysvar)], data: Uint8Array.of(1) },
    { programAddress: program, accounts: metas, data: Uint8Array.of(8) },
  ] };
}

let validator;
try {
  await account(signer.address, '11111111111111111111111111111111', Buffer.alloc(0));
  const [control, interrupted, forge] = await Promise.all([raid(1n), raid(2n), raid(3n, true)]);
  const port = Number(process.env.GEAR_TEST_PORT ?? 23899);
  const endpoint = 'http://127.0.0.1:' + port;
  validator = spawn('solana-test-validator', ['--bind-address', '127.0.0.1', '--rpc-port', String(port),
    '--faucet-port', String(port + 2), '--dynamic-port-range', (port + 10) + '-' + (port + 50),
    '--ledger', join(dir, 'ledger'), '--account-dir', accountsDir,
    '--bpf-program', program, heartrot, '--bpf-program', HYDRA_PROGRAM_ID, resolve(hydra), '--quiet'],
    { stdio: ['ignore', 'ignore', 'inherit'] });
  const rpc = createRpc(endpoint);
  for (let i = 0; i < 120; i++) {
    if (validator.exitCode != null || validator.signalCode) throw Error('Local validator exited during startup');
    // Agave can serve genesis account reads before the transaction-processing bank is warm.
    if (await rpc.getSlot({ commitment: 'confirmed' }).send().catch(() => 0n) >= 5n) break;
    if (i === 119) throw Error('Timed out starting local validator');
    await delay(300);
  }
  const read = async (address, decode) => {
    const { value } = await rpc.getAccountInfo(address, { encoding: 'base64', commitment: 'confirmed' }).send();
    return decode(Buffer.from(value.data[0], 'base64'));
  };
  const run = async (ixs) => {
    const signature = await sendInstructions(rpc, signer, ixs);
    await confirmSignature(rpc, signature);
    return signature;
  };

  assert.equal((await read(interrupted.arena, decodeArena)).sawHp, 40, 'local genesis has the target raid');
  assert((await rpc.getBalance(signer.address, {commitment: 'processed'}).send()).value > 0n, 'local genesis funds the session');
  assert((await rpc.getAccountInfo(program, { encoding: 'base64', commitment: 'processed' }).send()).value?.executable, 'local Heartrot executable');
  assert((await rpc.getAccountInfo(HYDRA_PROGRAM_ID, { encoding: 'base64', commitment: 'processed' }).send()).value?.executable, 'local Hydra executable');
  const shot = await run([shoot({ ...interrupted, programId: program, session: signer.address, seat: 0, dx: 0, dy: -127 })]);
  const hit = await read(interrupted.arena, decodeArena);
  assert.equal(hit.sawHp, 0); assert.equal(hit.harpoonHp, 360);
  assert.equal((await read(control.arena, decodeArena)).sawHp, 40);
  const interruptedTick = await run(interrupted.impact);
  const controlTick = await run(control.impact);
  for (const scenario of [interrupted, control]) assert.equal((await read(scenario.arena, decodeArena)).tick, 52);
  assert.equal(hit.sawBreakTick, 51);
  assert.equal((await read(interrupted.arena, decodeArena)).weaponContact, undefined);
  const contact = (await read(control.arena, decodeArena)).weaponContact;
  assert.deepEqual(contact, {tick: 52, kind: 1, hitMask: 1, dodgeMask: 0,
    x: 376, y: 440, primary: 0, pulls: [0, 0, 0, 0, 0]});
  const survivor = (await read(interrupted.players, decodePlayers)).slots[0];
  const victim = (await read(control.players, decodePlayers)).slots[0];
  assert.equal(survivor.hp, 100); assert.equal(survivor.damageDealt, 40); assert.equal(victim.hp, 55);
  const rescue = await run([raidAction({ ...forge, programId: program, session: signer.address,
    seat: 0, incarnation: 0, action: 'lantern' })]);
  for (let i = 1; i <= 20; i++) {
    // Give each trigger unique message bytes while the SDK reuses its cached blockhash.
    const data = Buffer.alloc(5);
    data[0] = 2;
    data.writeUInt32LE(200_000 + i, 1);
    await run([{ programAddress: 'ComputeBudget111111111111111111111111111111', accounts: [], data }, ...forge.impact]);
    let state;
    for (let poll = 0; poll < 50; poll++) {
      state = await read(forge.arena, decodeArena);
      if (state.tick === 51 + i) break;
      await delay(110); // A processed signature can precede the confirmed account read.
    }
    assert.equal(state.tick, 51 + i);
    if(i < 20) assert.equal(state.forge.channelTicks, i);
    else {
      assert.equal(state.forge.lantern, 'spent');
      assert.notEqual(state.forge.enemies[0].x, 320);
    }
  }
  const rescued = (await read(forge.players, decodePlayers)).slots[1];
  assert.equal(rescued.hp, 75);
  assert.equal(rescued.x, 512);
  console.log(JSON.stringify({ shot, interruptedTick, controlTick, interruptedHp: survivor.hp,
    controlHp: victim.hp, rescue, rescuedHp: rescued.hp }));
} finally {
  if (validator?.pid && validator.exitCode == null && !validator.signalCode) {
    const done = once(validator, 'exit');
    validator.kill('SIGTERM');
    await done;
  }
  await rm(dir, { recursive: true, force: true });
}
