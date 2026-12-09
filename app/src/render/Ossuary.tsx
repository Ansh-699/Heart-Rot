import { useEffect, useRef } from 'react';
import { nearestOssuaryLock, OSSUARY_LANE_RADIUS, OSSUARY_LOCKS, OSSUARY_SENTRIES, OSSUARY_SENTRY_PERIOD, PHASE_MUSTERING, type ArenaAccount } from '@heartrot/client';
import { mySeatSlot, useSelect } from '../state/store';
import { play } from './sfx';
import room from './rooms/ossuary.webp';
import bridge from './rooms/ossuary-bridge.webp';
import sealed from './rooms/ossuary-lock.webp';
import broken from './rooms/ossuary-broken.webp';
import sentry from './rooms/ossuary-sentry.webp';

const backdrop = <image href={room} width={1024} height={2048 / 3} />;
const hatches = <pattern id="ossuary-lane" patternUnits="userSpaceOnUse" width="16" height="28">
  <path d="m0 12 8 7 8-7" fill="none" stroke="#ffe1aa" strokeWidth="2" />
</pattern>;

export function Ossuary({ arena }: { arena: ArenaAccount }) {
  const locks = arena.ossuaryLocks ?? 0;
  const target = useSelect(s => {
    const slot = mySeatSlot(s);
    return slot && nearestOssuaryLock(slot.x, slot.y, s.arena?.ossuaryLocks ?? 0);
  });
  const deck = useRef<SVGGElement>(null);
  const previous = useRef(locks);
  useEffect(() => {
    const lowered = previous.current !== 3 && locks === 3;
    if ((locks & ~previous.current) !== 0) play(lowered ? 'gate' : 'chainJam');
    previous.current = locks;
    if (lowered && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const animation = deck.current?.animate(
        [{ transform: 'scaleY(.12)' }, { transform: 'scaleY(1)' }],
        { duration: 390, easing: 'cubic-bezier(.4,0,.75,1)' },
      );
      return () => animation?.cancel();
    }
  }, [locks]);
  const active = arena.phase === PHASE_MUSTERING && arena.fightAtTick === 0 && arena.tick > 0;

  return <g data-room="ossuary" data-locks={locks} pointerEvents="none">
    <defs>{hatches}</defs>
    <rect className="vp-void" x={-1024} y={-1024} width={3072} height={3072} fill="#091014" />
    {backdrop}
    <g ref={deck} data-bridge={locks === 3 ? 'down' : 'raised'}
      style={{ transformOrigin: '512px 416px', transform: locks === 3 ? 'scaleY(1)' : 'scaleY(.12)' }}>
      <image href={bridge} x="448" y="267" width="128" height="149" preserveAspectRatio="none" />
    </g>
    {OSSUARY_LOCKS.map((lock, i) => {
      const shattered = Boolean(locks & (1 << i));
      const aimed = lock === target && !shattered;
      return <g key={lock.x} transform={`translate(${lock.x} ${lock.y})`}
        data-ossuary-lock={i === 0 ? 'west' : 'east'} data-state={shattered ? 'broken' : aimed ? 'target' : 'sealed'}>
        <image href={shattered ? broken : sealed} x="-13" y="-31" width="26" height="62" />
        {aimed && <>
          <path d="M-11 -28 H-21 V-17 M11 -28 H21 V-17 M-21 17 V28 H-11 M21 17 V28 H11"
            fill="none" stroke="#26190e" strokeWidth="6" />
          <path d="M-11 -28 H-21 V-17 M11 -28 H21 V-17 M-21 17 V28 H-11 M21 17 V28 H11"
            fill="none" stroke="#ffe4a0" strokeWidth="3" />
          <path d="m-8 -47 8 10 8-10Z" fill="#ffe4a0" stroke="#291b11" strokeWidth="2" />
        </>}
      </g>;
    })}
    {OSSUARY_SENTRIES.map(({ x, impact }, i) => {
      const until = (impact - arena.tick % OSSUARY_SENTRY_PERIOD + OSSUARY_SENTRY_PERIOD) % OSSUARY_SENTRY_PERIOD;
      const warning = active && until > 0 && until <= 10;
      const firing = active && until === 0;
      const pose = firing ? 2 : warning ? 1 : active && until >= OSSUARY_SENTRY_PERIOD - 5 ? 3 : 0;
      return <g key={x}>
        <svg x={i === 0 ? 87 : 885} y="145" width="52" height="65" viewBox={`${pose * 160} 0 160 200`} overflow="hidden">
          <image href={sentry} width="640" height="200" />
        </svg>
        {(warning || firing) && <g data-sentry={firing ? 'fire' : 'aim'}>
          <rect x={x - OSSUARY_LANE_RADIUS} y="207" width={2 * OSSUARY_LANE_RADIUS} height="369"
            fill={firing ? '#ffca76' : '#ca613a'} fillOpacity={firing ? .48 : .16}
            stroke="#ffc781" strokeWidth={firing ? 3 : 1} strokeDasharray={warning ? '5 6' : undefined} />
          <rect x={x - OSSUARY_LANE_RADIUS} y="207" width={2 * OSSUARY_LANE_RADIUS} height="369" fill="url(#ossuary-lane)" opacity={.55} />
          {firing && <path d={`M${i === 0 ? 129 : 898} 178 L${x} 207 V576`} fill="none" stroke="#fff2d0" strokeWidth="3" />}
        </g>}
      </g>;
    })}
    {locks === 3
      ? <g data-ossuary-exit="" transform="translate(512 398)" fill="#b3edce" stroke="#1b352c" strokeWidth="2">
          <path d="m-12 -6 12 -9 12 9 -3 4 -9 -6 -9 6Z M-12 5 0 -4 12 5 9 9 0 3 -9 9Z" />
        </g>
      : target && <g transform={`translate(512 431) scale(${target === OSSUARY_LOCKS[0] ? -1 : 1} 1)`}
          fill="#f7dba0" stroke="#33281c" strokeWidth="2">
          <path d="M-21 -7 H4 V-14 L22 0 4 14 V7 H-21Z" />
          <path d="M-15 -2 H4 V2 H-15Z" fill="#76552e" stroke="none" />
        </g>}
  </g>;
}
