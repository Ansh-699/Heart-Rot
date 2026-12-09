import { useEffect, useRef } from 'react';
import { OSSUARY_LANE_RADIUS, OSSUARY_LOCKS, OSSUARY_SENTRIES, OSSUARY_SENTRY_PERIOD, PHASE_MUSTERING, type ArenaAccount } from '@heartrot/client';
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
  const deck = useRef<SVGGElement>(null);
  const previous = useRef(locks);
  useEffect(() => {
    const lowered = previous.current !== 3 && locks === 3;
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
    {OSSUARY_LOCKS.map(({ x, y }, i) => <image key={x} href={locks & (1 << i) ? broken : sealed}
      x={x - 13} y={y - 31} width="26" height="62" />)}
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
  </g>;
}
