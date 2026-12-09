// bun scripts/spike/sp_settle_race.ts — no RPC or persistent keys.
import assert from 'node:assert/strict';
import { getBase58Decoder } from '@solana/kit';
import * as g from '@heartrot/client';
import { matchSettle } from '../../worker/src/routes';
import { identityFromGuest } from '../../worker/src/auth';

const program = 'JCfWB9zDXYqAv2or2GVriN39enEudWstz3M8sKvVkzc5';
const env = { PROGRAM_ID: program, VALIDATOR_IDENTITY: program, TREASURY_SECRET_KEY: '1'.repeat(32),
  ER_ENDPOINT: 'http://er.test', BASE_RPC_URL: 'http://base.test', ROUTER_ENDPOINT: 'http://router.test' };
const keys = await g.matchPdas(program, 1n);
const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
const pubkey = getBase58Decoder().decode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
const ts = Date.now();
const sig = await crypto.subtle.sign('Ed25519', pair.privateKey, new TextEncoder().encode(g.guestChallenge(pubkey, ts)));
const guest = { pubkey, ts, signature: Buffer.from(sig).toString('base64') };
const identity = await identityFromGuest(guest);
function account(layout: typeof g.ARENA | typeof g.PLAYERS, phase = 0) {
  const bytes = Buffer.alloc(layout.size);
  bytes[0] = layout.discriminator;
  bytes[1] = g.LAYOUT_VERSION;
  if (layout === g.ARENA) {
    bytes[g.ARENA.offsets.phase] = phase;
    bytes.writeBigUInt64LE(1n, g.ARENA.offsets.arena_id);
    bytes.writeBigInt64LE(-1n, g.ARENA.offsets.crank_task_id);
  } else {
    bytes[g.PLAYERS.offsets.slots + g.PLAYER_SLOT.offsets.session_pubkey] = 1;
    bytes.set(identity, g.PLAYERS.offsets.slots + g.PLAYER_SLOT.offsets.identity);
  }
  return { owner: program, data: [bytes.toString('base64'), 'base64'], lamports: 500000, executable: false, rentEpoch: 0, space: bytes.length };
}
let failure = 'IllegalOwner', sends: string[] = [], phase = g.PHASE_SETTLING, partial = false;
globalThis.fetch = async (url, options) => {
  const host = new URL(String(url)).hostname;
  const { method, params, id } = JSON.parse(String(options?.body));
  const er = host === 'er.test';
  assert(['er.test', 'router.test', 'base.test'].includes(host));
  let result;
  switch(method) {
    case 'getDelegationStatus': result = { isDelegated: true, fqdn: env.ER_ENDPOINT }; break;
    case 'getAccountInfo':
      result = { context: { slot: 10 }, value: params[0] === keys.arena ? account(g.ARENA, phase)
        : partial && params[0] === keys.players ? { ...account(g.PLAYERS), owner: g.DELEGATION_PROGRAM_ID } : account(g.PLAYERS) };
      break;
    case 'getMultipleAccounts':
      assert.equal(host,'base.test');
      result = {context:{slot:20},value:[account(g.ARENA,g.PHASE_SETTLED),account(g.PLAYERS)]}; break;
    case 'getLatestBlockhash': result = {context:{slot:20},value:{blockhash:program,lastValidBlockHeight:100}}; break;
    case 'sendTransaction': sends.push(host);result = '1'.repeat(64);break;
    case 'getSignatureStatuses':
      result={context:{slot:20},value:[{slot:20,confirmations:null,confirmationStatus:'finalized',
        err:er ? {InstructionError:[0,failure]} : null}]};break;
    default: throw Error('Unexpected method '+method);
  }
  return Response.json({jsonrpc:'2.0',id,result});
};
const request=()=>matchSettle(env as Parameters<typeof matchSettle>[0],{arenaId:'1',guest});
for(const refusal of ['IllegalOwner','Immutable']){
  failure=refusal;sends=[];
  const response=await request();assert.equal(response.status,200);assert.equal((await response.json()).committed,true);
  assert.deepEqual(sends,['er.test','base.test']);
}
phase=g.PHASE_SETTLED;sends=[];
assert.equal((await request()).status,200);assert.deepEqual(sends,['base.test']);
partial=true;sends=[];
const pending=await request();assert.equal(pending.status,202);assert.equal((await pending.json()).committed,false);
assert.deepEqual(sends,[]);
partial=false;identity.fill(0);
assert.equal((await request()).status,403);assert.deepEqual(sends,[]);
console.log('Both competing settlement refusals reconciled. Returning rosters wait and unseated callers cannot settle.');
