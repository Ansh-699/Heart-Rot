import { PHASE_FIGHTING, ZONE_ARENA, raidCombat, type RaidAction } from '@heartrot/client';
import { mySeatSlot, type State } from '../state/store';

export type RaidIntent = RaidAction;

export function raidLoadout(state: State) {
  const { arena, boss } = state;
  const seat = mySeatSlot(state);
  if (!arena || !boss || (arena.raidCombatVersion ?? 0) < 1 || arena.phase !== PHASE_FIGHTING ||
      !seat?.occupied || seat.zone !== ZONE_ARENA) return null;
  return raidCombat(seat, arena, boss);
}

export function available(action: RaidIntent, loadout: NonNullable<ReturnType<typeof raidLoadout>>): boolean {
  if (action === 'heartburst') return loadout.charge >= 100;
  if (action === 'dodge') return loadout.dodgeTicks === 0;
  return loadout.blessingAvailable;
}
