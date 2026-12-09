import type { Address } from '@solana/kit';
import { decodeArena, type HeartrotRpc } from '../../packages/client/src/index';

/** Cleanup probes accept any delegated arena, including ones armed before Hydra. */
export async function readCrankTaskId(er: HeartrotRpc, arena: Address): Promise<bigint> {
  const { value } = await er.getAccountInfo(arena, { encoding: 'base64' }).send();
  if (!value) throw new Error(`Arena ${arena} is missing on the rollup`);
  return decodeArena(Buffer.from(value.data[0], 'base64')).crankTaskId;
}
