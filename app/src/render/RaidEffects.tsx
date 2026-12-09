import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  MAX_SEATS, MUZZLES, PART_HITBOXES, PHASE_FIGHTING, RAID_BURST_RADIUS, ZONE_ARENA,
  raidCombat, type ArenaAccount, type BossAccount, type PlayersAccount,
} from '@heartrot/client';
import { play } from './sfx';
import './part-fragments.css';

type Kind = 'dodge' | 'perfect' | 'heartburst' | 'blessing' | 'combo';
type Effect = { id: number; kind: Kind; x: number; y: number; dx: number; dy: number; label?: string };

const SHARDS = [
  { dx: -29, apex: -24, dy: 26, turn: -125, size: 1 },
  { dx: 19, apex: -37, dy: 22, turn: 105, size: .8 },
  { dx: 43, apex: -19, dy: 34, turn: 155, size: 1.25 },
  { dx: 53, apex: -9, dy: 19, turn: -80, size: .65 },
] as const;

type Break = { part: number; x: number; y: number; direction: number };

function PartFragments({ arena, boss }: { arena: ArenaAccount; boss: BossAccount }) {
  const previous = useRef(boss);
  const [breaks, setBreaks] = useState<Break[]>([]);
  useEffect(() => {
    const last = previous.current;
    previous.current = boss;
    if (arena.phase !== PHASE_FIGHTING || last === boss) return;
    const fresh: Break[] = [];
    for (const [part, box] of PART_HITBOXES.entries()) {
      if ((last.parts[part] ?? 0) <= 0 || boss.parts[part] !== 0 || (boss.partsMax[part] ?? 0) <= 0) continue;
      const muzzle = MUZZLES.find(m => m.part === part);
      const x = muzzle?.x ?? box.x + box.w / 2;
      const y = muzzle?.y ?? box.y + box.h / 2;
      fresh.push({ part, x: boss.x + x, y: boss.y + y, direction: x < 0 ? -1 : 1 });
    }
    if (fresh.length) setBreaks(active => [...active.filter(a => !fresh.some(b => a.part === b.part)), ...fresh]);
  }, [arena.phase, boss]);

  return <>{breaks.map(({ part, x, y, direction }) => (
    <g key={part} transform={`translate(${x} ${y}) scale(${direction} 1)`}
      data-raid-fx="part-break" data-part={part}>
      <g className={`part-fragments material-${part === 4 || part === 7 ? 'bronze' : part < 4 ? 'thorn' : 'bone'}`}
        onAnimationEnd={e => {
          if (e.target === e.currentTarget) setBreaks(active => active.filter(b => b.part !== part));
        }}>
        {SHARDS.map(({ dx, dy, apex, turn, size }) => (
          <g key={dx} className="part-fragment" style={{
            '--dx': `${dx}px`, '--dy': `${dy}px`, '--apex': `${apex}px`, '--turn': `${turn}deg`,
          } as CSSProperties}>
            <g transform={`scale(${size})`}>
              <path d="M-7 -3h4v-2h7v2h4v3H5v2H1v2h-5V2h-3z" fill="var(--chip-dark)"/>
              <path d="M-5 -2h4v-2h5v2H2v2h-4v1h-3z" fill="var(--chip-light)"/>
            </g>
          </g>
        ))}
        <g transform="translate(19 25)">
          <path className="part-dust" d="M-12 1h3v-3h5v-2h5v3h6v2h6v2h-25z"/>
        </g>
        <path className="part-fracture" d="M-12 -6h6v3h5v-3h3v6h5v3h4 M-1 -3v9h-4"/>
      </g>
    </g>
  ))}</>;
}

export function RaidEffects({ arena, boss, players, localSeat }: {
  arena: ArenaAccount; boss: BossAccount; players: PlayersAccount; localSeat: number;
}) {
  const previous = useRef(players);
  const sequence = useRef(0);
  const [effects, setEffects] = useState<Effect[]>([]);
  useEffect(() => {
    const last = previous.current;
    previous.current = players;
    if (last === players) return;
    const next: Effect[] = [];
    for (const slot of players.slots) {
      const old = last.slots[slot.seat];
      if (!slot.occupied || !old?.occupied || slot.zone !== ZONE_ARENA || old.zone !== ZONE_ARENA ||
          slot.combatWord === old.combatWord || !slot.identity.every((v, i) => v === old.identity[i])) continue;
      const a = raidCombat(old, arena, boss), b = raidCombat(slot, arena, boss);
      const add = (kind: Kind, label?: string) => next.push({
        id: ++sequence.current, kind, label, x: slot.x, y: slot.y, dx: old.x - slot.x, dy: old.y - slot.y,
      });
      if ((a.eventSeq !== b.eventSeq || a.event !== b.event) && b.event !== 'none') {
        add(b.event);
        if (slot.seat === localSeat) play(b.event === 'heartburst' ? 'looseSuper' : b.event === 'perfect' ? 'chargeReady' : 'door');
      }
      if (b.blessings.length > a.blessings.length) add('blessing', b.blessings.at(-1));
      if (b.combo >= 3 && Math.floor(b.combo / 3) > Math.floor(a.combo / 3)) add('combo', `×${b.combo}`);
    }
    if (next.length) setEffects(active => [...active, ...next].slice(-MAX_SEATS * 3));
  }, [players, arena, boss, localSeat]);
  return <g aria-hidden="true" pointerEvents="none">
    <PartFragments arena={arena} boss={boss}/>
    {effects.map(fx => <g key={fx.id} transform={`translate(${fx.x} ${fx.y})`} data-raid-fx={fx.kind}>
      <g className="raid-fx-life" onAnimationEnd={e => {
        if (e.target === e.currentTarget) setEffects(active => active.filter(v => v.id !== fx.id));
      }}>
        {fx.kind === 'heartburst' ? <>
          <circle r={RAID_BURST_RADIUS} fill="none" stroke="#efb881" strokeOpacity=".5" strokeWidth="1.5"/>
          <g className="raid-shockwave">
            <circle r={RAID_BURST_RADIUS} fill="#d9435924" stroke="#b84c61" strokeWidth="7"/>
            <circle r={RAID_BURST_RADIUS - 2} fill="none" stroke="#ffe6af" strokeWidth="2.6"/>
            <circle r={RAID_BURST_RADIUS * .87} fill="none" stroke="#ffaca2" strokeOpacity=".6" strokeWidth="1.5"/>
            {Array.from({length: 16}, (_, i) => <path key={i} transform={`rotate(${22.5 * i})`}
              d={`M ${RAID_BURST_RADIUS-18} 0 l 18 -3 8 3 -8 3 z`} fill="#ffe6af"/>)}
          </g>
          <path d="M0 -49 -8 -58 -8 -62 -5 -65 0 -61 5 -65 8 -62 8 -58z" fill="#ffcfaa" stroke="#603343" strokeWidth="2"/>
        </> : fx.kind === 'dodge' ? <>
          <path d={`M${fx.dx} ${fx.dy+17} Q0 22 0 17`} stroke="#a8e9d3" strokeWidth="5" strokeOpacity=".55" fill="none"/>
          <ellipse cx={fx.dx} cy={fx.dy+18} rx="15" ry="5" stroke="#94e1d4" fill="none"/>
        </> : fx.kind === 'perfect' ? <>
          <ellipse className="raid-parry" cy="18" rx="33" ry="12" fill="#65dab522" stroke="#b0ffdf" strokeWidth="2"/>
          <text className="raid-fx-caption" y="-39">Perfect dodge</text>
        </> : <text className="raid-fx-caption" y="-40">{fx.label}</text>}
      </g>
    </g>)}
  </g>;
}
