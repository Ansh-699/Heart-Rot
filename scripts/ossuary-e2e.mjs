// Session-signed floor traversal against a locally deployed SBF. The floor-clock
// arming fixture replaces the MagicBlock scheduler, which offline Surfpool lacks.
// Run with Node 24: node scripts/ossuary-e2e.mjs [path/to/heartrot.so]
import assert from 'node:assert/strict';
import { generateKeyPairSigner, getAddressEncoder } from '@solana/kit';
import { startSandbox, waitFor } from './raid-sandbox.mjs';

const {
  ARENA, MOVE_MS, SLOT_MS, PHASE_MUSTERING, ZONE_ARENA, ZONE_OSSUARY,
  claimSeat, confirmSignature, decodeArena, enterGate, gateAt, movePlayer, ossuaryAim,
  ossuaryExit, refusalOf, sendInstructions, shoot,
} = await import('@heartrot/client');

const sandbox = await startSandbox({ expedition: true, binaryPath: process.argv[2] });
try {
  const { arena, players, boss, signer, kitRpc, rpc, read, edit } = sandbox.fixture;
  const { programId } = sandbox;
  const o = ARENA.offsets;
  const arenaState = async () => decodeArena(await read(arena));
  const session = await generateKeyPairSigner();
  await rpc('requestAirdrop', [session.address, 200_000_000]);
  const seat = 0;
  let transactions = 0;
  async function submit(key, instruction) {
    const sig = await sendInstructions(kitRpc, key, [instruction]);
    await confirmSignature(kitRpc, sig, { timeoutMs: 8_000, pollMs: 40 });
    transactions++;
    return sig;
  }
  await submit(signer, claimSeat({ programId, arena, players, treasury: signer.address, seat,
    skinId: 0, class: 0, sessionPubkey: session.address, identity: getAddressEncoder().encode(session.address) }));
  const addresses = { programId, arena, players, boss, session: session.address, seat };
  let seq = 0;
  async function move(dir) {
    const slot = await sandbox.slot(seat);
    await waitFor(async () => (await rpc('getSlot')) - slot.lastMoveTick >= MOVE_MS / SLOT_MS, 'movement credit');
    await submit(session, movePlayer({ ...addresses, dir, seq: ++seq }));
  }
  async function walkUntil(dir, condition) {
    for (let i = 0; i < 64; i++) {
      if (condition(await sandbox.slot(seat))) return;
      await move(dir);
    }
    assert.fail('destination out of reach in direction ' + dir);
  }
  const gate = () => submit(session, enterGate(addresses));
  await walkUntil(0, s => gateAt(s.x, s.y) === 0);
  const lobbyGateSignature = await gate();
  assert.equal((await sandbox.slot(seat)).zone, ZONE_OSSUARY);

  await edit(arena, bytes => {
    bytes[o.phase] = PHASE_MUSTERING;
    bytes.writeUInt32LE(bytes.readUInt32LE(o.tick) + 900, o.enrage_at_tick);
  });
  await assert.rejects(gate, error => refusalOf(error).name === 'NotOnGate');
  await walkUntil(0, s => s.y <= 416);
  await assert.rejects(() => move(0), error => refusalOf(error).name === 'BlockedByWall');

  const shots = [];
  for (const [dir, mask] of [[6, 0], [2, 1]]) {
    await walkUntil(dir, s => ossuaryAim(s.x, s.y, mask) !== null);
    const slot = await sandbox.slot(seat);
    const [dx, dy] = ossuaryAim(slot.x, slot.y, mask);
    shots.push(await submit(session, shoot({ ...addresses, dx, dy })));
    const state = await arenaState();
    assert.equal(state.ossuaryLocks, mask === 0 ? 1 : 3);
    assert.equal(state.seatOccupied, 1);
    assert.equal(state.fightAtTick, 0);
  }
  await walkUntil(6, s => s.x <= 528);
  await walkUntil(0, s => ossuaryExit(s.x, s.y));
  const exitSignature = await gate();
  const final = await arenaState();
  assert.equal((await sandbox.slot(seat)).zone, ZONE_ARENA);
  assert.equal(final.fightAtTick, final.tick + 30);
  assert.equal(final.phase, PHASE_MUSTERING);
  assert.equal(final.aliveCount, 1);
  console.log(JSON.stringify({ validator: 'offline Surfpool', sha256: sandbox.sha256, signedTransactions: transactions,
    lobbyGateSignature, westLock: shots[0], eastLock: shots[1], exitSignature, revealTicks: final.fightAtTick - final.tick }));
} finally {
  await sandbox.close();
}
