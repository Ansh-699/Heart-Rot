import { ZONE_ARENA, ZONE_FORGE } from '@heartrot/client';
import { forgeActionAvailable } from '../input/raid-abilities';
import { mySeatSlot, useSelect } from '../state/store';
import glass from '../render/rooms/forge-glass.webp';
import ember from '../render/rooms/forge-ember.webp';
import lantern from '../render/rooms/forge-lantern.webp';
import type { RaidControls } from './RaidAbilities';

const relics = [
  { action: 'glass', name: 'Glass Fletching', effect: 'Charged arrows fork on impact', icon: glass },
  { action: 'ember', name: 'Emberstep', effect: 'Dodges leave a burning trail', icon: ember },
] as const;

export function ForgeActions({ pending, submit }: RaidControls) {
  const choice = useSelect(s => forgeActionAvailable('glass', s));
  const rescue = useSelect(s => forgeActionAvailable('lantern', s));
  const zone = useSelect(s => mySeatSlot(s)?.zone);
  const fallen = useSelect(s => s.players?.slots.some(p => p.occupied && !p.hp));
  const ready = useSelect(s => s.status === 'live');
  const relic = useSelect(s => s.arena?.forge?.relics[mySeatSlot(s)?.seat ?? -1] ?? 0);
  const light = useSelect(s => s.arena?.forge?.lantern);
  const channel = useSelect(s => s.arena?.forge?.channelTicks ?? 0);
  if (!light || (zone !== ZONE_FORGE && zone !== ZONE_ARENA)) return null;
  if (!choice && !rescue && !relic && light !== 'channel' && light !== 'primed') return null;
  return <section className="forge-actions" aria-label="Forge relics and rescue">
    {choice && <div role="group" aria-label="Choose one run relic" className="forge-choices">
      <strong>Choose one relic</strong>
      {relics.map(r => <button key={r.action} disabled={!ready || pending.includes('glass') || pending.includes('ember')}
        onClick={() => submit(r.action)}><img alt="" src={r.icon}/><span>{r.name}<small>{r.effect}</small></span></button>)}
    </div>}
    {relic > 0 && relics[relic - 1] && <span className="forge-equipped"><img alt="" src={relics[relic - 1]!.icon}/>{relics[relic - 1]!.name}</span>}
    {rescue && <button disabled={!ready || pending.includes('lantern')} onClick={() => submit('lantern')}>
      <img alt="" src={lantern}/><span>{fallen ? 'Revive ally' : 'Prime rescue lantern'}<small>Stay at the lantern for 2 seconds</small></span>
    </button>}
    {light === 'channel' && <progress aria-label="Lighting rescue lantern" max={20} value={channel}/>}
    {light === 'primed' && <span className="forge-equipped">Rescue lantern lit</span>}
  </section>;
}
