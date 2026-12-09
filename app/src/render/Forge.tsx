import { useEffect, useRef } from 'react';
import { forgeTrails, FORGE_LANTERN, type ArenaAccount } from '@heartrot/client';
import room from './rooms/drowned-forge.webp';
import enemies from './rooms/forge-enemies.webp';
import lantern from './rooms/forge-lantern.webp';
import { play } from './sfx';
import './forge.css';

type ForgeState = NonNullable<ArenaAccount['forge']>;
type Enemy = ForgeState['enemies'][number];

const hall = <image href={room} width="1024" height={2048 / 3} />;
const rows = { shield: 0, bell: 1, guard: 2 } as const;
const names = { shield: 'Shieldbearer', bell: 'Bell-ringer', guard: 'Ember wight' } as const;

function ForgeEnemy({ enemy, tick }: { enemy: Enemy; tick: number }) {
  const { x, y, hp, maxHp, facing, kind, pose } = enemy;
  const flash = useRef<SVGGElement>(null);
  const previous = useRef({ hp, tick, pose });
  useEffect(() => {
    const old = previous.current;
    previous.current = { hp, tick, pose };
    if (tick < old.tick || tick - old.tick > 3) return;
    if (hp < old.hp && hp > 0) {
      flash.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 190 });
      play('hitPart');
    }
    if (pose !== old.pose && hp) {
      if (pose === 'ring') play('forgeBell');
      if (pose === 'strike') play('slam');
    }
  }, [hp, pose, tick]);
  if (!hp) return null;
  const winding = pose === 'windup' || pose === 'ring';
  const striking = pose === 'strike' || pose === 'recover';
  const frame = winding ? 1 : striking ? 2 : 0;
  const size = kind === 'shield' ? 99 : kind === 'bell' ? 79 : 66;
  return <g data-enemy={kind} data-pose={pose} aria-label={`${names[kind]}, ${hp} health`}
    className="forge-actor" style={{ transform: `translate(${x}px, ${y}px)` }}>
    <ellipse cy="-2" rx={size * .28} ry={size * .085} fill="#120d10" opacity=".65" />
    {kind === 'shield' && (pose === 'walk' || winding) && <g transform={`rotate(${facing * 45})`}>
      <path d="M-23-20Q0-40 23-20" fill="none" stroke="#e9bd78" strokeWidth={winding ? 4 : 2} opacity=".9" />
      {winding && <path d="m-7-38 7-9 7 9" fill="none" stroke="#ffdf98" strokeWidth="2" />}
    </g>}
    {pose === 'ring' && <ellipse className="forge-bell-tell" cy="-3" rx="46" ry="15" fill="none" stroke="#edbe69" strokeWidth="2" strokeDasharray="8 5" />}
    <g transform={facing >= 5 ? 'scale(-1 1)' : undefined}>
      <svg className={pose === 'walk' ? 'forge-stride' : undefined} x={-size / 2} y={-size} width={size} height={size}
        viewBox={`${frame * 256} ${rows[kind] * 256} 256 256`} overflow="hidden">
        <image href={enemies} width="768" height="768"/>
      </svg>
    </g>
    {winding && <path d="M-5 0 0-7 5 0" transform={`translate(0 ${-size - 9})`} fill="none" stroke="#ffde95" strokeWidth="2" />}
    <g transform={`translate(-16 ${-size - 5})`}>
      <rect width="32" height="3" fill="#211821" stroke="#171118" strokeWidth="2" />
      <rect width={32 * Math.min(hp / Math.max(1, maxHp), 1)} height="3" fill={kind === 'bell' ? '#f4c579' : '#db8764'} />
    </g>
    <g ref={flash} opacity="0" stroke="#ffe4ab" strokeWidth="2" fill="none">
      <path d="m-15-46-9-7m14 2-2-7m20 20 9 2m-7-10 8-5"/>
    </g>
  </g>;
}

export function Lantern({ forge }: { forge: ForgeState }) {
  const spent = forge.lantern === 'spent';
  const lit = forge.lantern === 'primed' || forge.lantern === 'channel';
  return <g transform={`translate(${FORGE_LANTERN.x} ${FORGE_LANTERN.y})`} data-lantern={forge.lantern} aria-label={`Rescue lantern, ${forge.lantern}`}>
    <ellipse cy="1" rx="18" ry="5" fill={lit ? '#ffc565' : '#130e11'} opacity=".55" />
    <image href={lantern} x="-18" y="-45" width="36" height="46" opacity={spent ? .38 : 1} />
    {lit && <circle cy="-23" r="4" fill="#fff0b4" />}
    {forge.lantern === 'channel' && <circle cy="-23" r="11" fill="none" stroke="#ffd283" strokeWidth="2" pathLength="20"
      strokeDasharray={`${forge.channelTicks} 20`} transform="rotate(-90 0 -23)" />}
  </g>;
}

export function Forge({ arena }: { arena: ArenaAccount }) {
  const forge = arena.forge;
  return <g data-room="forge" data-cleared={forge?.cleared ?? false} pointerEvents="none">
    <rect className="vp-void" x={-1024} y={-1024} width={3072} height={3072} fill="#110e11" />
    {hall}
    {forge && <>
      {forge.cleared ? <path className="forge-open" d="M468 224h88" stroke="#ffd892" strokeWidth="3" strokeDasharray="6 5"/> :
        <g stroke="#66564d" strokeWidth="4" opacity=".9"><path d="m465 192 95 30m-95 0 95-30" /></g>}
      <Lantern forge={forge} />
      {forge.enemies.map((enemy, i) => ({ enemy, i })).sort((a,b) => a.enemy.y - b.enemy.y)
        .map(({ enemy, i }) => <ForgeEnemy key={i} enemy={enemy} tick={arena.tick} />)}
    </>}
  </g>;
}

export function EmberTrails({ arena }: { arena: ArenaAccount }) {
  return <g aria-hidden="true">{forgeTrails(arena).map(({seat,x,y,ticks,facing}) => (
    <g key={seat} data-ember-trail={seat} transform={`translate(${x} ${y}) rotate(${facing * 45})`} opacity={Math.min(.9, ticks / 5)}>
      <circle r="40" fill="#e95721" fillOpacity=".12" />
      <path d="m-3 32-4-11 6-9-5-10 3-8-3-7 6-19 4 13-3 10 5 9-4 11 4 6z" fill="#df5f25"/>
      <path d="m1 22-3-9 3-12-2-10 2-13 2 15-1 10 2 6z" fill="#ffe2a1"/>
    </g>))}</g>;
}
