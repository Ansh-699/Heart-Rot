import { PHASE_FIGHTING, PHASE_MUSTERING, ZONE_ARENA, ZONE_OSSUARY, ZONE_FORGE, FORGE_LANTERN, FORGE_LANTERN_RANGE, raidCombat, type RaidAction } from '@heartrot/client';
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

export function forgeActionAvailable(action: RaidIntent, state: State): boolean {
  const seat = mySeatSlot(state);
  const arena = state.arena;
  const forge = arena?.forge;
  if (!seat?.hp || !arena || !forge || ![PHASE_MUSTERING, PHASE_FIGHTING].includes(arena.phase)) return false;
  if (action === 'glass' || action === 'ember') {
    return seat.zone === ZONE_FORGE && forge.cleared && forge.relics[seat.seat] === 0;
  }
  if (action !== 'lantern' || (seat.zone !== ZONE_FORGE && seat.zone !== ZONE_ARENA) ||
      forge.lantern !== 'ready' || Math.hypot(seat.x - FORGE_LANTERN.x, seat.y - FORGE_LANTERN.y) > FORGE_LANTERN_RANGE) return false;
  const fallen = state.players?.slots.some(s => s.occupied && !s.hp &&
    (s.zone === ZONE_OSSUARY || s.zone === ZONE_FORGE || s.zone === ZONE_ARENA));
  return !!fallen || (seat.zone === ZONE_FORGE && arena.phase === PHASE_MUSTERING && (arena.entrants ?? arena.aliveCount) <= 1);
}
