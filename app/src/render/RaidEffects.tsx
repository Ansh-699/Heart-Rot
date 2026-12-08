import { useEffect, useRef, useState } from 'react';
import { RAID_BURST_RADIUS, ZONE_ARENA, raidCombat, type ArenaAccount, type BossAccount, type PlayersAccount } from '@heartrot/client';
import { play } from './sfx';

type Kind = 'dodge' | 'perfect' | 'heartburst' | 'blessing' | 'combo';
type Effect = { id: number; kind: Kind; x: number; y: number; dx: number; dy: number; label?: string };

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
          slot.combatWord === old.combatWord || !slot.sessionPubkey.every((v, i) => v === old.sessionPubkey[i])) continue;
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
    if (next.length) setEffects(active => [...active, ...next]);
  }, [players, arena, boss, localSeat]);
  return <g aria-hidden="true" pointerEvents="none">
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
