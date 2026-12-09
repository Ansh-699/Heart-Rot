import { getBase58Decoder, getProgramDerivedAddress, type Address } from '@solana/kit';
import { type ArenaAccount, MAX_SEATS, isWeekly, WEEKLY_FLAG } from './layout';
import { u64le } from './pda';
import { raiderTag } from './tag';

const MONDAY = Date.UTC(1970, 0, 5);
const WEEK_MS = 7 * 86400000;
export const weeklyNumber = (ms: number) => Math.floor((ms - MONDAY) / WEEK_MS);
export const weeklyMonday = (week: number) => MONDAY + week * WEEK_MS;
export const arenaWeek = (id: bigint) => Number((id & ~WEEKLY_FLAG) >> 32n);
/** Independent hourly matchmaking windows keep a week's completed runs off its lobby scan. */
export function weeklyLobbyStart(ms: number): bigint {
  const week = weeklyNumber(ms);
  const hour = Math.floor((ms - weeklyMonday(week)) / 3600000);
  return WEEKLY_FLAG | (BigInt(week) << 32n) | (BigInt(hour) << 16n);
}
export const weeklyForgeFirst = (a: ArenaAccount) => isWeekly(a.arenaId) && ((a.affixSeed[0] ?? 0) & 1) !== 0;
export const weeklyMirrored = (a: ArenaAccount) => isWeekly(a.arenaId) && ((a.affixSeed[1] ?? 0) & 1) !== 0;
export const weeklyDamageBonus = (a: ArenaAccount) => isWeekly(a.arenaId) ? 1 + (a.affixSeed[2] ?? 0) % 4 : 0;

export async function victoryPda(programAddress: Address, id: bigint, incarnation: number) {
  const key = new Uint8Array(10);
  key.set(u64le(id));
  new DataView(key.buffer).setUint16(8, incarnation, true);
  return (await getProgramDerivedAddress({ programAddress, seeds: ['victory', key] }))[0];
}

/** Public profile fragment; display tags alone are too short to attribute an award. */
export const trophyProfile = (identity: Uint8Array) => getBase58Decoder().decode(identity.subarray(8,24));
export const VICTORY_SIZE = 33 + MAX_SEATS * 32;
export function decodeVictory(data: Uint8Array) {
  if (data.length !== VICTORY_SIZE || String.fromCharCode(...data.subarray(0,4)) !== 'HRV1') throw Error('Invalid victory account');
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const id = v.getBigUint64(4, true);
  const raiders: string[] = [];
  const profiles: string[] = [];
  for (let i = 33; i < data.length; i += 32) {
    const identity = data.subarray(i,i+32);
    if (identity.some(Boolean)) { raiders.push(raiderTag(identity)); profiles.push(trophyProfile(identity)); }
  }
  return { arenaId: id.toString(), incarnation: v.getUint16(12,true), difficulty: data[14]!,
    entrants: data[15]!, week: isWeekly(id) ? arenaWeek(id) : null, ticks: v.getUint32(20,true),
    flawless: data[24] === 1, slot: Number(v.getBigUint64(25,true)), raiders, profiles };
}
export type Victory = ReturnType<typeof decodeVictory> & { address: string };
export type Trophy = { name: string; run: Victory };
export function weeklyBoards(runs: Victory[], week: number) {
  const ranked = runs.filter(r => r.week === week).sort((a,b) => a.ticks - b.ticks || a.slot - b.slot || a.address.localeCompare(b.address));
  return { solo: ranked.filter(r => r.entrants === 1).slice(0,50), party: ranked.filter(r => r.entrants > 1).slice(0,50) };
}
export function firstTrophies(runs: Victory[], raider: string): Trophy[] {
  const clears = runs.filter(r => r.profiles.includes(raider)).sort((a,b) => a.slot - b.slot || a.address.localeCompare(b.address));
  const earned: Trophy[] = [];
  for (const [name, run] of [
    ['Saw blade', clears.find(r => r.difficulty === 1)],
    ['Harpoon', clears.find(r => r.difficulty === 2)],
    ['Cracked-heart crest', clears.find(r => r.flawless)],
  ] as const) if (run) earned.push({ name, run });
  return earned;
}
