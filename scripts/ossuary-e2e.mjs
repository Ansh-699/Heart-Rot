// Session-signed floor traversal against a locally deployed SBF. The floor-clock
// arming fixture replaces the MagicBlock scheduler, which offline Surfpool lacks.
// Run with Node 24: node scripts/ossuary-e2e.mjs [path/to/heartrot.so]
import assert from 'node:assert/strict';
import { generateKeyPairSigner, getAddressEncoder } from '@solana/kit';
import { startSandbox, waitFor } from './raid-sandbox.mjs';

const {
  ARENA, MOVE_MS, SLOT_MS, PHASE_MUSTERING, ZONE_ARENA, ZONE_OSSUARY,
  claimSeat, confirmSignature, decodeArena, enterGate, gateAt, movePlayer, ossuaryAim,
  forgeAim, forgeExit, glassForks, raycastShot, raidAction, ZONE_FORGE, PHASE_FIGHTING,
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
  const entrance = await sandbox.slot(seat);
  await walkUntil(0, s => s.y <= 416);
  await assert.rejects(() => move(0), error => refusalOf(error).name === 'BlockedByWall');

  await walkUntil(4, s => s.y === entrance.y);
  const shots = [];
  for (const mask of [0, 1]) {
    const slot = await sandbox.slot(seat);
    assert.deepEqual([slot.x, slot.y], [entrance.x, entrance.y]);
    const before = await arenaState();
    assert.equal(before.ossuaryLocks, mask);
    const [dx, dy] = ossuaryAim(slot.x, slot.y, before.ossuaryLocks);
    await waitFor(async () => await rpc('getSlot') > slot.lastShotTick + 80, 'lock shot cooldown');
    shots.push(await submit(session, shoot({ ...addresses, dx, dy })));
    const state = await arenaState();
    assert.equal(state.ossuaryLocks, mask === 0 ? 1 : 3);
    assert.equal(state.seatOccupied, 1);
    assert.equal(state.fightAtTick, 0);
  }

  await walkUntil(0, s => ossuaryExit(s.x, s.y));
  let exitSignature = await gate();
  if ((await arenaState()).raidCombatVersion >= 4) {
    assert.equal((await sandbox.slot(seat)).zone, ZONE_FORGE);
    const relic = action => submit(session, raidAction({...addresses, incarnation:1, action}));
    await assert.rejects(() => relic('glass'), error => refusalOf(error).name === 'WrongZone');
    await walkUntil(6, s => s.x <= 192);
    // From this flank the floor's south-facing shield cannot block the bow.
    for (let shot=0; shot<15; shot++) {
      const state=await arenaState();
      if(state.forge.cleared) break;
      const slot=await sandbox.slot(seat);
      await waitFor(async () => await rpc('getSlot') > slot.lastShotTick + 80, 'weapon cooldown');
      const [dx,dy]=forgeAim(slot.x,slot.y,state.forge);
      await submit(session, shoot({...addresses, dx,dy}));
    }
    assert.equal((await arenaState()).forge.cleared,true, JSON.stringify((await arenaState()).forge.enemies));
    await relic('glass');
    assert.equal((await arenaState()).forge.relics[seat],1);
    await assert.rejects(() => relic('ember'), error => refusalOf(error).name === 'WrongZone');
    await walkUntil(2, s => s.x >= 496);
    await walkUntil(0, s => s.y <= 496);
    await relic('lantern');
    assert.equal((await arenaState()).forge.channelSeat,seat);
    await walkUntil(0, s => forgeExit(s.x,s.y));
    exitSignature=await gate();
  }
  const final = await arenaState();
  assert.equal((await sandbox.slot(seat)).zone, ZONE_ARENA);
  assert.equal(final.fightAtTick, final.tick + 30);
  assert.equal(final.phase, PHASE_MUSTERING);
  assert.equal(final.aliveCount, 1);
  let glassShot, glassDamage;
  if(final.raidCombatVersion>=4) {
    // Offline Surfpool has no Hydra crank. Advance the phase only, keeping the
    // real equipped relic, actors and signed gate coordinates from the traversal.
    await edit(arena, bytes => {
      bytes[o.phase]=PHASE_FIGHTING;
      bytes.writeUInt32LE(final.fightAtTick+20,o.tick);
      bytes.writeUInt32LE(0,o.fight_at_tick);
    });
    const boss=await sandbox.bossState();
    const hero=await sandbox.slot(seat);
    let aim;
    for(let deg=0;deg<360 && !aim;deg++) {
      const dx=Math.round(127*Math.cos(deg*Math.PI/180)),dy=Math.round(127*Math.sin(deg*Math.PI/180));
      const contact=raycastShot(hero.x,hero.y,dx,dy,boss.parts,boss.x,boss.y);
      if(contact.struck && !contact.core && glassForks(hero.x,hero.y,dx,dy,boss).some(ray=>typeof ray.hit==='number'))
        aim={dx,dy};
    }
    assert(aim,'the real boss has a charged arrow angle with a second hittable part');
    await waitFor(async() => await rpc('getSlot') - hero.lastMoveTick >= 100, 'charged hold');
    glassShot=await submit(session, shoot({...addresses,...aim,tier:1}));
    glassDamage=(await sandbox.slot(seat)).damageDealt-hero.damageDealt;
    assert(glassDamage>=150,'charged knight hit plus at least one half-damage branch');
  }
  console.log(JSON.stringify({ validator: 'offline Surfpool', sha256: sandbox.sha256, signedTransactions: transactions,
    lobbyGateSignature, westLock: shots[0], eastLock: shots[1], exitSignature, glassShot, glassDamage, revealTicks: final.fightAtTick - final.tick }));
} finally {
  await sandbox.close();
}
