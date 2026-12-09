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
  const supported = useSelect(s => (s.arena?.raidCombatVersion ?? 0) >= 1);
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
      {eligible && <div className="raid-choices" role="group" aria-labelledby="raid-blessing-title">
        <p id="raid-blessing-title">Choose a blessing</p>
        {gifts.map(([id, name, effect]) => <button key={id} aria-label={`Choose ${name}`} aria-describedby={`gift-${id}`}
          disabled={!live || blessingPending} onClick={() => submit(id)}>
          <i aria-hidden="true" className={`raid-item ${id}`}/><strong>{name}</strong><small id={`gift-${id}`}>{effect}</small>
        </button>)}
      </div>}
      <div className="raid-ability-line">
        {combat.combo > 1 && <strong className="raid-combo" aria-label={`Combo ${combat.combo}`}><i aria-hidden="true" className="raid-item bow"/>×{combat.combo}</strong>}
        <button className="raid-dodge" aria-label="Dodge" aria-keyshortcuts="Shift" aria-describedby="dodge-state"
          disabled={!live || dodgePending || !available('dodge', combat)} onClick={() => submit('dodge')}>
          <i aria-hidden="true" className="raid-item dodge"/><span className="raid-slot-name">Dodge <kbd>Shift</kbd></span>
          <small id="dodge-state">{dodgePending ? 'Sending' : combat.dodgeTicks ? `${(combat.dodgeTicks * tickMs / 1000).toFixed(1)}s` : 'Ready'}</small></button>
        <button className="raid-burst" aria-label="Heartburst" aria-keyshortcuts="Q" aria-describedby="burst-state"
          disabled={!live || castPending || !available('heartburst', combat)} onClick={() => submit('heartburst')}>
          <i aria-hidden="true" className="raid-item heartburst"/><span className="raid-slot-name">Heartburst <kbd>Q</kbd></span>
          <span className="raid-charge"><meter aria-label="Heartburst charge" min={0} max={100} value={combat.charge}/>
            <small id="burst-state">{castPending ? 'Sending' : combat.charge >= 100 ? 'Ready' : `${combat.charge}%`}</small></span></button>
      </div>
      {combat.blessings.length > 0 && <ul className="raid-gifts" aria-label="Active blessings">
        {combat.blessings.map((gift, rank) => <li key={rank}><i aria-hidden="true" className={`raid-item ${gift}`}/>{gift}</li>)}
      </ul>}
    </section>
  );
}
