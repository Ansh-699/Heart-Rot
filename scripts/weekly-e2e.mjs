// Offline only. Build the SBF with HEARTROT_TREASURY set to the supplied disposable key's public address.
// node scripts/weekly-e2e.mjs /path/to/test/heartrot.so /path/to/test-treasury.json
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createKeyPairSignerFromBytes, getBase58Decoder } from '@solana/kit';
import { startSandbox, openBrowser } from './raid-sandbox.mjs';
const { ARENA, PLAYERS, PLAYER_SLOT, PHASE_SETTLED, OUTCOME_WIN, ZONE_ARENA, matchPdas, initArena,
  initLeaderboard, leaderboardPda, victoryPda, writeLeaderboard, decodeArena, decodeVictory,
  decodeLeaderboard, weeklyNumber, weeklyMonday, weeklyLobbyStart, weeklyBoards, firstTrophies, trophyProfile,
  confirmSignature, sendInstructions } = await import('@heartrot/client');
const [binaryPath, keyPath] = process.argv.slice(2);
assert(binaryPath && keyPath, 'Supply a local SBF and its disposable test treasury');
const key = Uint8Array.from(JSON.parse(await readFile(keyPath,'utf8')));
const k = await createKeyPairSignerFromBytes(key);
const sandbox = await startSandbox({binaryPath});
try {
  const {read, edit, rpc, kitRpc} = sandbox.fixture;
  const {programId} = sandbox;
  const payer = k.address;
  const monday = weeklyMonday(weeklyNumber(Date.now()) - 1);
  assert.equal(weeklyNumber(monday - 1) + 1, weeklyNumber(monday));
  const base = weeklyLobbyStart(monday), week = weeklyNumber(monday);
  const ai = await rpc('requestAirdrop',[payer,2_000_000_000]);
  await confirmSignature(kitRpc,ai);
  const leaderboard = await leaderboardPda(programId);
  async function send(ix) {
    const sig = await sendInstructions(kitRpc,k,[ix]);
    await confirmSignature(kitRpc,sig,{timeoutMs:10_000,pollMs:50});
    return sig;
  }
  await send(initLeaderboard({programId,payer,leaderboard}));
  const identity = new Uint8Array(32).fill(17);
  const archive=[], seeds=[];
  for(const [id,party,ticks,deaths] of [[base,1,999,0],[base+1n,1,800,1],[base+2n,3,700,0],[weeklyLobbyStart(monday+7*86400000),1,650,0]]) {
    const pdas = await matchPdas(programId,id);
    await send(initArena({programId,payer,...pdas,arenaId:id,incarnation:1,validatorIdentity:payer,crankAuthority:payer}));
    seeds.push([...decodeArena(await read(pdas.arena)).affixSeed]);
    // Seed only a completed run. Tag 10 creates and fills the actual immutable receipt via CPI.
    await edit(pdas.arena,b=>{
      const o=ARENA.offsets;
      b[o.phase]=PHASE_SETTLED; b[o.outcome]=OUTCOME_WIN; b[o.raid_combat_version]=4;
      b[o.raid_size]=party; b[o.difficulty]=2;
      b[o.bullets+120*8+7]=party;
      b.writeUInt32LE(ticks,o.tick);
    });
    await edit(pdas.players,b=>{
      const start=PLAYERS.offsets.slots, o=PLAYER_SLOT.offsets;
      b[start+o.zone]=ZONE_ARENA; b[start+o.session_pubkey]=1;
      b.set(identity,start+o.identity); b.writeUInt16LE(deaths,start+o.deaths);
    });
    const victory=await victoryPda(programId,id,1);
    const ix=writeLeaderboard({programId,payer,...pdas,leaderboard,victory});
    await send(ix);
    const original=await read(victory);
    await send(ix);
    assert.deepEqual(await read(victory),original);
    archive.push({address:victory,...decodeVictory(original)});
  }
  assert.deepEqual(seeds[0],seeds[1]); assert.deepEqual(seeds[1],seeds[2]); assert.notDeepEqual(seeds[2],seeds[3]);
  const {solo,party}=weeklyBoards(archive,week);
  assert.deepEqual(solo.map(r=>r.ticks),[800,999]);
  assert.deepEqual(party.map(r=>r.ticks),[700]);
  assert.equal(weeklyBoards(archive,week+1).solo[0].ticks,650);
  assert.equal(decodeLeaderboard(await read(leaderboard)).lastArenaId,0n);
  const trophies=firstTrophies(archive,trophyProfile(identity));
  assert.deepEqual(trophies.map(t=>t.name),['Harpoon','Cracked-heart crest']);
  assert.equal(trophies[1].run.address,archive[0].address);
  assert.equal(archive[1].flawless,false);
  assert.deepEqual(firstTrophies(archive,'unearned'),[]);
  const worker = await import('../worker/src/routes.ts');
  const env = { PROGRAM_ID:programId, VALIDATOR_IDENTITY:payer, BASE_RPC_URL:sandbox.fixture.endpoint, TREASURY_SECRET_KEY:getBase58Decoder().decode(key) };
  const response = await worker.honors(env,new URLSearchParams({week:String(week),raider:trophyProfile(identity)}));
  const shown = await response.json();
  assert.deepEqual(shown.solo.map(r=>r.ticks),[800,999]);
  assert.deepEqual(shown.trophies.map(t=>t.name),['Harpoon','Cracked-heart crest']);
  const redirect = await worker.victoryReceipt(env,archive[0].address);
  assert.equal(redirect.status,302);
  assert.match(redirect.headers.get('Location'),/^https:\/\/explorer.solana.com\/tx\/.+\?cluster=devnet$/);
  if (process.argv[4]) {
    const browser = await openBrowser();
    try {
      const page = await browser.newPage({viewport:{width:390,height:844}});
      const errors=[];
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/api/honors*', async route => {
        const result = await worker.honors(env,new URL(route.request().url()).searchParams);
        await route.fulfill({status:result.status,contentType:'application/json',body:await result.text()});
      });
      await page.goto(process.argv[4]);
      assert.match(await page.getByRole('link',{name:'Weekly descent',exact:true}).getAttribute('href'), /descent=weekly/);
      await page.getByRole('button',{name:'Trophy wall',exact:true}).click();
      const wall = page.getByRole('dialog',{name:'Raid trophy wall'});
      await wall.getByText('65.0 s',{exact:true}).waitFor();
      await wall.getByRole('button',{name:/Inspect trophies for/}).first().click();
      const trophy=wall.locator('article[data-earned=true]').filter({hasText:'Harpoon'});
      await trophy.getByRole('link').waitFor();
      assert.match(await trophy.getByRole('link').getAttribute('href'),/api\/victory\?address=/);
      await wall.getByRole('button',{name:'Previous week'}).click();
      await wall.getByText('80.0 s',{exact:true}).waitFor();
      await wall.getByText('70.0 s',{exact:true}).waitFor();
      assert.deepEqual(errors,[]);
    } finally { await browser.close(); }
  }
  console.log(JSON.stringify({records:archive.length,solo:solo.map(r=>r.ticks),party:party.map(r=>r.ticks),trophies:trophies.map(t=>t.name),rollover:true}));
} finally { await sandbox.close(); }
