import { useEffect, useRef, useState } from 'react';
import { PART_HITBOXES, PIT_BOT, ZONE_ARENA, type ArenaAccount, type BossAccount, type PlayersAccount } from '@heartrot/client';
import { scheduledWeapon } from './BossEncounter';
import { play } from './sfx';
import gearSheet from './boss-gear.webp';

const IMPACT = 12;
const PILLAR_Y = 448;
const SAW_TIP = 66;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// Hinged industrial blade. Its leading tooth is the contact point.
const blade = <g transform="scale(.386) rotate(-35)">
  <svg x="-113" y="-149" width="320" height="320" viewBox="640 0 320 320" overflow="hidden">
    <image href={gearSheet} width="1280" height="640" />
    <path className="hr-cutting-teeth" transform="translate(640)" d="M154 154L253 204Q296 233 267 260Q243 282 216 260L134 207"
      stroke="#f8cc87" strokeWidth="4" strokeDasharray="4 15" opacity=".8" fill="none"/>
  </svg>
</g>;

function Ram({ x, y, tx, ty, side }: { x: number; y: number; tx: number; ty: number; side: number }) {
  const elbowX = (x + tx) / 2 - side * 28;
  const elbowY = (y + ty) / 2 - 24;
  const limb = `M${x} ${y}L${elbowX} ${elbowY} ${tx} ${ty}`;
  return <g fill="none" strokeLinejoin="bevel">
    <path d={limb} stroke="#211c21" strokeWidth="15"/><path d={limb} stroke="#705b50" strokeWidth="9"/>
    <path d={limb} stroke="#b79d77" strokeWidth="2"/>
    <circle cx={elbowX} cy={elbowY} r="7" fill="#493b39" stroke="#b6976b" strokeWidth="2"/>
  </g>;
}

export function Pillars({ bait }: { bait: number }) {
  return <g data-gear-pillars="">
    {[2, 5].map(lane => <g key={lane} transform={`translate(${lane * 128 + 64} ${PILLAR_Y})`}>
      <ellipse cy="4" rx="20" ry="5" fill="#14101b" opacity=".7"/>
      <path d="M-17 2L-14 -5 -10 -6 -9 -38 -14 -41 -13 -48 1 -52 15 -47 14 -40 10 -37 10 -7 16 -4 18 3 1 7Z" fill="#3e3a41" stroke="#27232a" strokeWidth="2"/>
      <path d="M-9 -38L1 -35 1 0 -9 -4Z" fill="#736a64"/><path d="M1 -35L10 -38 10 -5 1 0Z" fill="#534b4c"/>
      <path d="M-13 -46L1 -41 14 -45M-9 -29L1 -26 10 -30M-9 -22L1 -19 10 -23" fill="none" stroke={bait === lane ? '#d8fbff' : '#85aeb4'} strokeWidth="2.5"/>
    </g>)}
  </g>;
}

function Sparks({ x, y, dodge }: { x: number; y: number; dodge?: boolean }) {
  return <g data-contact-cue={dodge ? 'dodge' : 'impact'} transform={`translate(${x} ${y})`}>
    {dodge ? <g stroke="#b4eee2" fill="none" strokeWidth="2"><path d="M-11 -7l-10 9 10 6M0 -7l-10 9 10 6"/></g> :
      <g className="hr-contact-sparks" strokeLinecap="square" fill="none">
        <path d="M-7 -3l-13 -6m14 13 -10 7m18 -17 3 -12m3 14 16 -7m-14 15 10 10" stroke="#f4bd78" strokeWidth="3"/>
        <path d="M-6 -4l-4 -2m13 -7 2 -5m5 15 7 5" stroke="#fff0c7" strokeWidth="3"/><circle r="4" fill="#fff3cc"/>
      </g>}
  </g>;
}

export function WeaponContact({ arena, boss, players, localSeat, reduced, onShake }: {
  arena: ArenaAccount; boss: BossAccount; players: PlayersAccount; localSeat?: number; reduced: boolean; onShake: (units: number) => void;
}) {
  const strike = arena.weaponContact;
  const tick = strike?.tick ?? 0;
  const previous = useRef({ tick, clock: arena.tick });
  const [flash, setFlash] = useState(0);
  useEffect(() => {
    const before = previous.current;
    previous.current = { tick, clock: arena.tick };
    if (!strike || tick <= before.tick || tick < before.clock || arena.tick - before.clock > 3
      || arena.tick - tick > 2 || document.visibilityState !== 'visible') return;
    setFlash(tick);
    if (strike.kind === 4) play('chainJam');
    else if (strike.hitMask === 0) play(strike.dodgeMask ? 'chainWhiff' : 'stoneScrape');
    if (!reduced && localSeat !== undefined && (strike.hitMask & (1 << localSeat))) onShake(3.5);
  }, [arena.tick, localSeat, onShake, reduced, strike, tick]);

  const attack = scheduledWeapon(arena);
  const age = arena.tick - tick;
  const lane = arena.gearLane ?? 0;
  const side = lane < 4 ? -1 : 1;
  const cx = lane * 128 + 64;
  const startX = boss.x - 132, startY = boss.y - 29;
  const rollAge = arena.tick - (arena.sawBreakTick ?? 0);
  const rolling = !!arena.sawBreakTick && rollAge >= 0 && rollAge <= 9;
  const cut = PART_HITBOXES[3]!;
  const cutX = boss.x + cut.x + cut.w / 2, cutY = boss.y + cut.y + cut.h / 2;
  const valid = strike && age >= 0 && age <= 9;
  const effects = valid && flash === tick && age < 4;
  const showingSaw = attack?.index === 0 && attack.offset >= 8;
  const sawOffset = showingSaw ? attack.offset : 0;
  const sweep = clamp((sawOffset - 8) / 5);
  const retract = clamp((sawOffset - 15) / 6);
  const launch = clamp((sawOffset - 8) / 3);
  const angle = side > 0 ? sweep * Math.PI / 2 : Math.PI - sweep * Math.PI / 2;
  const reach = showingSaw && valid && strike.kind === 1 && strike.hitMask && age < 3;
  const tipX = reach ? strike.x : boss.x + Math.cos(angle) * 210;
  const tipY = reach ? strike.y - 10 : boss.y + Math.sin(angle) * 210;
  const sawAngle = reach ? Math.atan2(tipY - startY, tipX - startX) : angle;
  const sawX = mix(startX, tipX - Math.cos(sawAngle) * SAW_TIP, launch * (1 - retract));
  const sawY = mix(startY, tipY - Math.sin(sawAngle) * SAW_TIP, launch * (1 - retract));
  const hookOffset = attack?.index === 1 ? attack.offset : 0;
  const originX = boss.x + 127, originY = boss.y - 43;
  const primary = valid ? strike.primary : -1;
  const steps = valid && primary >= 0 ? ((strike.pulls[primary >> 2] ?? 0) >> ((primary & 3) * 2)) & 3 : 0;
  const hooked = valid && strike.kind === 2 && primary >= 0;
  const pillar = arena.harpoonBaited && attack?.index === 1;
  const hookAimX = hooked ? strike.x : cx;
  const hookAimY = hooked ? strike.y - 11 - steps * 16 * clamp(age / 3) : pillar ? PILLAR_Y - 24 : PIT_BOT - 8;
  const travel = clamp((hookOffset - 9) / 3) * (1 - clamp((hookOffset - 16) / 5));
  const hookX = mix(originX, hookAimX, travel), hookY = mix(originY, hookAimY, travel);
  const sag = (hooked || pillar) && hookOffset >= IMPACT ? 0 : 14 * travel;
  return <g aria-hidden="true" pointerEvents="none" data-weapon-contact={valid ? strike.kind : undefined}>
    {showingSaw && <g data-saw-swing="">
      <Ram x={startX} y={startY} tx={sawX} ty={sawY} side={side}/>
      <g className="hr-gear-travel" style={{transform:`translate(${sawX}px,${sawY}px) rotate(${sawAngle}rad)`}}>{blade}</g>
    </g>}
    {rolling && <g data-saw-counter="">
      <path d={`M${startX} ${startY} L${cutX} ${cutY}`} stroke="#e4a263" strokeWidth="2" strokeDasharray="6 9" opacity=".75"/>
      <g className="hr-gear-travel" style={{transform:`translate(${mix(startX,cutX,clamp(rollAge/8))}px,${mix(startY,cutY,clamp(rollAge/8))}px) rotate(${reduced ? 0 : rollAge * 43}deg) scale(.65)`}}>{blade}</g>
    </g>}
    {hookOffset >= 9 && <g data-hook-travel="">
      <path d={`M${originX} ${originY} Q${(originX+hookX)/2} ${(originY+hookY)/2+sag} ${hookX} ${hookY}`} fill="none" stroke="#312d31" strokeWidth="5"/>
      <path d={`M${originX} ${originY} Q${(originX+hookX)/2} ${(originY+hookY)/2+sag} ${hookX} ${hookY}`} fill="none" stroke="#d2c6aa" strokeWidth="3" strokeDasharray="5 3"/>
      <g className="hr-gear-travel" style={{transform:`translate(${hookX}px,${hookY}px) rotate(${Math.atan2(hookY-originY,hookX-originX)}rad)`}}>
        <path d="M-24 -3H-11L-15 -10 -3 -6 3 0 -3 5 -15 10 -11 3H-24Z" fill="#d7d9c5" stroke="#4e5961" strokeWidth="2"/>
      </g>
      {hooked && players.slots.map(slot => {
        if (slot.seat === primary || !(strike.hitMask & (1 << slot.seat))) return null;
        return <path key={slot.seat} d={`M${hookX} ${hookY}L${slot.x} ${slot.y-11}`} stroke="#bfcad0"
          strokeWidth="2" strokeDasharray="4 2" fill="none" opacity={1 - clamp(age/6)}/>;
      })}
      {pillar && hookOffset >= IMPACT && <path d={`M${cx-12} ${PILLAR_Y-28}l24 6 -24 3 22 4`} fill="none" stroke="#f1ce94" strokeWidth="3"/>}
    </g>}
    {effects && players.slots.map(slot => {
      const bit = 1 << slot.seat;
      if (slot.zone !== ZONE_ARENA || !((strike.hitMask | strike.dodgeMask) & bit)) return null;
      return <Sparks key={slot.seat} x={slot.seat === primary ? strike.x : slot.x}
        y={(slot.seat === primary ? strike.y : slot.y) - 11} dodge={!!(strike.dodgeMask & bit)}/>;
    })}
    {effects && !strike.hitMask && !strike.dodgeMask && <Sparks x={strike.kind === 1 ? boss.x : cx}
      y={strike.kind === 1 ? boss.y + 210 : strike.kind === 4 ? PILLAR_Y - 24 : PIT_BOT - 8}/>}
  </g>;
}
