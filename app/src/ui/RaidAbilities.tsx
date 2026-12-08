import { type RaidAction, type RaidBlessing } from '@heartrot/client';
import { available, raidLoadout } from '../input/raid-abilities';
import { mySeatSlot, useSelect, useStore } from '../state/store';
import './raid-abilities.css';

export interface RaidControls {
  pending: readonly RaidAction[];
  submit(action: RaidAction): void;
}

const gifts: readonly [RaidBlessing, string, string][] = [
  ['fletching', 'Fletching', '+3 shot damage'],
  ['vitality', 'Vitality', '+24 health'],
  ['resonance', 'Resonance', '+50 charge · +18 burst damage'],
];

export function RaidAbilities({ pending, submit }: RaidControls) {
  const store = useStore();
  // Subscribe to visible values. Each crank rewrites accounts even if no ability changed.
  const supported = useSelect(s => s.arena?.raidCombatVersion === 1);
  const live = useSelect(s => s.status === 'live' && (mySeatSlot(s)?.hp ?? 0) > 0);
  const eligible = useSelect(s => !!raidLoadout(s)?.blessingAvailable);
  useSelect(s => s.arena?.phase);
  useSelect(s => mySeatSlot(s)?.zone);
  useSelect(s => mySeatSlot(s)?.combatWord);
  const tickMs = useSelect(s => s.match?.tickMs ?? 100);
  const state = store.getState(), seat = mySeatSlot(state);
  const combat = supported ? raidLoadout(state) : null;
  if (!combat || !seat) return null;
  const castPending = pending.includes('heartburst'), dodgePending = pending.includes('dodge');
  const blessingPending = pending.some(a => a !== 'dodge' && a !== 'heartburst');
  return (
    <section className="raid-hotbar" aria-label="Raid abilities">
      {eligible && <div className="raid-choices" aria-label="Choose a blessing">
        <p>Choose a blessing</p>
        {gifts.map(([id, name, effect]) => <button key={id} aria-label={`Choose ${name}`} disabled={!live || blessingPending}
          onClick={() => submit(id)}><strong>{name}</strong><small>{effect}</small></button>)}
      </div>}
      <div className="raid-ability-line">
        <button className="raid-dodge" aria-label="Dodge" disabled={!live || dodgePending || !available('dodge', combat)}
          onClick={() => submit('dodge')}><span>Dodge <kbd>Shift</kbd></span>
          <small>{dodgePending ? 'Sending' : combat.dodgeTicks ? `${(combat.dodgeTicks * tickMs / 1000).toFixed(1)}s` : 'Ready'}</small></button>
        <button className="raid-burst" aria-label="Heartburst" disabled={!live || castPending || !available('heartburst', combat)}
          onClick={() => submit('heartburst')}><span>Heartburst <kbd>Q</kbd></span>
          <span className="raid-charge"><meter aria-label="Heartburst charge" min={0} max={100} value={combat.charge}/>
            <small>{castPending ? 'Sending' : combat.charge >= 100 ? 'Ready' : `${combat.charge}%`}</small></span></button>
        {combat.combo > 1 && <strong className="raid-combo" aria-label={`Combo ${combat.combo}`}>×{combat.combo}</strong>}
      </div>
      {combat.blessings.length > 0 && <div className="raid-gifts" aria-label="Active blessings">{combat.blessings.join(' · ')}</div>}
    </section>
  );
}
