import { useEffect, useRef } from 'react';
import {
  CORE,
  ENRAGE_TICKS,
  GEAR_HITBOXES,
  PHASE_FIGHTING,
  PHASE_MUSTERING,
  PIT_TOP,
  PIT_BOT,
  SLAM_LANE_W,
  TIER_HARD,
  TIER_MEDIUM,
  type ArenaAccount,
  type BossAccount,
} from '@heartrot/client';
import gearSheet from './boss-gear.webp';
import { play } from './sfx';

export const OPENING_SHOT_TICK = 10;
const FIRST_SPECIAL = 40;
const SPECIAL_PERIOD = 80;
const IMPACT = 12;
const RECOVERY_END = 21;

export function encounterElapsed(arena: ArenaAccount) {
  if ((arena.raidCombatVersion ?? 0) < 2 || arena.phase !== PHASE_FIGHTING) return null;
  return Math.max(0, arena.tick - Math.max(0, arena.enrageAtTick - ENRAGE_TICKS));
}

export function entranceTick(arena: ArenaAccount) {
  if ((arena.raidCombatVersion ?? 0) < 2 || arena.phase !== PHASE_MUSTERING) return null;
  if (!arena.fightAtTick) return 0;
  return Math.min(30, Math.max(0, 30 - (arena.fightAtTick - arena.tick)));
}

export function scheduledWeapon(arena: ArenaAccount) {
  const elapsed = encounterElapsed(arena);
  if (elapsed === null || elapsed < FIRST_SPECIAL || arena.difficulty < TIER_MEDIUM) return null;
  const since = elapsed - FIRST_SPECIAL;
  const offset = since % SPECIAL_PERIOD;
  const cycle = Math.floor(since / SPECIAL_PERIOD);
  const index = arena.difficulty === TIER_HARD && cycle % 2 === 1 ? 1 : 0;
  if (index === 1 && arena.jammedHarpoonAt === elapsed - offset) return null;
  const hp = index === 1 ? arena.harpoonHp : arena.sawHp;
  return hp && offset <= RECOVERY_END ? { index, offset, cycle } : null;
}

export function GateReveal({ tick }: { tick: number }) {
  const lift = Math.min(1, Math.max(0, (tick - 5) / 17));
  const fade = Math.min(1, (30 - tick) / 6);
  return (
    <g className="hr-portcullis" opacity={fade} aria-label="The Reliquary rises behind the gate">
      <defs>
        <clipPath id="hr-reveal-arch">
          <path d="M-170 1V-208Q-165-279 0-316Q165-279 170-208V1Z" />
        </clipPath>
        <linearGradient id="hr-gate-iron">
          <stop stopColor="#191a27" />
          <stop offset=".42" stopColor="#535061" />
          <stop offset=".57" stopColor="#a39386" />
          <stop offset=".7" stopColor="#363341" />
          <stop offset="1" stopColor="#151521" />
        </linearGradient>
      </defs>
      <path d="M-170 0V-208Q-165-279 0-316Q165-279 170-208V0" stroke="#221c27" strokeWidth="11" fill="none" />
      <path d="M-170 0V-208Q-165-279 0-316Q165-279 170-208V0" stroke="#74645a" strokeWidth="2" fill="none" />
      <g clipPath="url(#hr-reveal-arch)">
        <g className="hr-gate-lift" style={{ transform: 'translateY(' + -lift * 335 + 'px)' }}>
          {[-144, -108, -72, -36, 0, 36, 72, 108, 144].map((x) => (
            <path
              key={x}
              transform={'translate(' + x + ')'}
              d="M-4-321H4V-13L0 0L-4-13Z"
              fill="url(#hr-gate-iron)"
              stroke="#17151e"
            />
          ))}
          {[-196, -77].map((y) => (
            <g key={y} transform={'translate(0 ' + y + ')'}>
              <path d="M-177-4H177V4H-177Z" fill="#413940" stroke="#806d5b" />
              {[-144, -108, -72, -36, 0, 36, 72, 108, 144].map((x) => (
                <circle key={x} cx={x} cy="0" r="2" fill="#b4a187" />
              ))}
            </g>
          ))}
        </g>
        {[-1, 1].map((side) => (
          <g key={side} transform={'scale(' + side + ' 1)'}>
            <path d={'M173 -308L159 ' + (-105 - 202 * lift)} stroke="#292536" strokeWidth="6" />
            <path
              d={'M173 -308L159 ' + (-105 - 202 * lift)}
              stroke="#b39872"
              strokeWidth="3"
              strokeDasharray="3 4"
            />
          </g>
        ))}
      </g>
    </g>
  );
}

function Weapon({
  index,
  hp,
  maxHp,
  offset,
  reduced,
  armed,
  deployed,
}: {
  index: number;
  hp: number;
  maxHp: number;
  offset?: number;
  reduced: boolean;
  armed: boolean;
  deployed: boolean;
}) {
  const oldHp = useRef(hp);
  const ring = useRef<SVGGElement>(null);
  useEffect(() => {
    if (hp < oldHp.current) {
      if (!hp) play('partBreak');
      if (!reduced) ring.current?.animate([{ opacity: 1, transform: 'scale(.65)' }, { opacity: .9, offset: .28 }, { opacity: 0, transform: 'scale(1.5)' }], { duration: 210 });
    }
    oldHp.current = hp;
  }, [hp, reduced]);
  const frame = !hp ? 3 : offset === undefined ? 0 : offset < IMPACT ? 1 : 2;
  const box = GEAR_HITBOXES[index]!;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const size = index === 0 ? 123 : 116;
  const kick =
    offset === undefined || reduced
      ? 0
      : offset < IMPACT
        ? (offset / IMPACT) * (index === 0 ? -13 : 5)
        : ((RECOVERY_END - offset) / (RECOVERY_END - IMPACT)) * (index === 0 ? 17 : -7);
  const tint = index === 0 ? '#ffbc69' : '#8de0ee';
  return (
    <g className="hr-weapon" data-gear={index === 0 ? 'saw' : 'harpoon'} data-frame={frame}>
      <g opacity={deployed ? .8 : 1} transform={'rotate(' + kick + ' ' + cx + ' ' + cy + ')'}>
        <svg
          x={cx - size * (index === 0 ? 0.36 : 0.7)}
          y={cy - size * (index === 0 ? 0.46 : 0.57)}
          width={size}
          height={size}
          viewBox={(deployed ? 3 : frame) * 320 + ' ' + index * 320 + ' 320 320'}
          overflow="hidden"
        >
          <image href={gearSheet} width="1280" height="640" style={{ imageRendering: 'auto' }} />
          {!deployed && index === 0 && (frame === 1 || frame === 2) && (
            <path
              className="hr-saw-chain"
              transform={'translate(' + frame * 320 + ')'}
              d="M158 157L253 204Q294 232 268 258Q247 283 218 262L134 207"
              stroke="#f2b160"
              strokeWidth="4"
              strokeDasharray="5 13"
              fill="none"
              opacity=".78"
            />
          )}
        </svg>
      </g>
      {index === 1 && !hp && <path d={`M${cx} ${cy}q6 42 -17 47l-4 -7`} fill="none" stroke="#aaa396" strokeWidth="3" strokeDasharray="3 2" />}
      {armed && hp > 0 && (
        <g transform={'translate(' + cx + ' ' + cy + ')'}>
          <circle r="9" fill="none" stroke="#211b22" strokeWidth="3" />
          <circle
            r="9"
            transform="rotate(-90)"
            fill="none"
            stroke={tint}
            strokeWidth="2"
            pathLength="100"
            strokeDasharray={(hp * 100) / maxHp + ' 100'}
          />
          {frame === 1 && (
            <path
              className="hr-rev-teeth"
              d="M-14-3V3M14-3V3M-3-14H3M-3 14H3"
              fill="none"
              stroke={tint}
              strokeWidth="2"
            />
          )}
        </g>
      )}
      <g ref={ring} style={{transformOrigin: `${cx}px ${cy}px`}} opacity="0" stroke="#fff4c8" strokeWidth="2" fill="none">
        <circle cx={cx} cy={cy} r="13" />
        <path transform={`translate(${cx} ${cy})`} fill="#dba474" stroke="none" d="m-16 2 -7 3 2 3 6-3zm19-17 4-6 3 3-4 5zm12 20 6 2-2 3-5-2z" />
        <path transform={'translate(' + cx + ' ' + cy + ')'} d="M-17-10l-6-4m37 1 5-5m-2 26 5 3" />
      </g>
    </g>
  );
}

export function BossEquipment({ arena, reduced }: { arena: ArenaAccount; reduced: boolean }) {
  const attack = scheduledWeapon(arena);
  if ((arena.raidCombatVersion ?? 0) < 2 || arena.difficulty < TIER_MEDIUM) return null;
  // The unsigned presentation can show which weapons the locked tier brings in;
  // the target rings appear only after begin_fight initializes their on-chain HP.
  const arriving = arena.phase === PHASE_MUSTERING;
  const armed = arena.phase === PHASE_FIGHTING;
  const sawMax = arena.difficulty === TIER_HARD ? 480 : 320;
  return (
    <>
      <Weapon
        index={0}
        deployed={(arena.raidCombatVersion ?? 0) >= 3 && attack?.index === 0 && attack.offset >= 8}
        armed={armed}
        hp={arriving ? sawMax : (arena.sawHp ?? 0)}
        maxHp={sawMax}
        offset={attack?.index === 0 ? attack.offset : undefined}
        reduced={reduced}
      />
      {arena.difficulty === TIER_HARD && (
        <Weapon
          index={1}
          deployed={false}
          armed={armed}
          hp={arriving ? 360 : (arena.harpoonHp ?? 0)}
          maxHp={360}
          offset={attack?.index === 1 ? attack.offset : undefined}
          reduced={reduced}
        />
      )}
    </>
  );
}

export function EncounterWarning({ arena, boss }: { arena: ArenaAccount; boss: BossAccount }) {
  const elapsed = encounterElapsed(arena);
  const entrance = entranceTick(arena);
  const attack = scheduledWeapon(arena);
  const cue =
    entrance !== null && entrance >= 5 && entrance < 22
      ? 'gate'
      : elapsed !== null && elapsed < OPENING_SHOT_TICK
        ? 'slamWarn'
        : attack
          ? attack.offset < IMPACT
            ? attack.index === 0
              ? (arena.sawHp ?? 480) < (arena.difficulty === TIER_HARD ? 240 : 160) ? 'sawRattle' : 'sawRev'
              : 'harpoonWind'
            : attack.index === 0
              ? 'sawLand'
              : 'harpoonLand'
          : null;
  const last = useRef<{ tick: number; cue: typeof cue } | null>(null);
  useEffect(() => {
    const prev = last.current;
    if (
      cue &&
      prev &&
      cue !== prev.cue &&
      arena.tick >= prev.tick &&
      arena.tick - prev.tick <= 3 &&
      document.visibilityState === 'visible'
    )
      play(cue);
    last.current = { tick: arena.tick, cue };
  }, [cue, arena.tick]);
  if (elapsed === null) return null;
  if (elapsed < OPENING_SHOT_TICK) {
    const x = boss.x + CORE.x;
    const y = boss.y + CORE.y;
    return (
      <g data-attack="opening" fill="none" stroke="#ffcf89" aria-label="Opening shot straight down from the core">
        <path d={'M' + x + ' ' + y + 'V' + PIT_BOT} stroke="#5e1b26" strokeWidth="8" opacity=".75" />
        <path d={'M' + x + ' ' + y + 'V' + PIT_BOT} strokeWidth="2" strokeDasharray="9 5" />
        {[40, 106, 172, 238, 304].map((d) => (
          <path key={d} d={'M' + (x - 5) + ' ' + (y + d) + 'l5 7 5-7'} strokeWidth="2" />
        ))}
        <circle cx={x} cy={y} r={17 - elapsed} strokeWidth="2" />
      </g>
    );
  }
  if (!attack) return null;
  const lane = arena.gearLane ?? 0;
  const landed = attack.offset >= IMPACT;
  const opacity = landed ? (RECOVERY_END + 1 - attack.offset) / 10 : 0.62 + attack.offset * 0.025;
  const tint = attack.index === 0 ? '#ffaf5d' : '#9fe6f1';
  if (attack.index === 1) {
    const x = lane * SLAM_LANE_W;
    const center = x + SLAM_LANE_W / 2;
    return (
      <g data-attack="harpoon" opacity={opacity} fill="none" stroke={tint} aria-label="Harpoon lane">
        <rect
          x={x}
          y={PIT_TOP}
          width={SLAM_LANE_W}
          height={PIT_BOT + 1 - PIT_TOP}
          fill={tint}
          fillOpacity={landed ? 0.29 : 0.12}
          strokeWidth="2"
        />
        {[0, 1, 2, 3, 4].map((i) => (
          <path key={i} d={'M' + (center - 13) + ' ' + (PIT_TOP + 30 + i * 84) + 'l13-9 13 9'} strokeWidth="2" />
        ))}
        {landed && (arena.raidCombatVersion ?? 0) < 3 && (
          <path
            d={'M' + (boss.x + 57) + ' ' + (boss.y - 4) + 'L' + center + ' ' + (PIT_BOT - 10)}
            stroke="#c1b6aa"
            strokeWidth="3"
            strokeDasharray="5 2"
          />
        )}
        {landed && (arena.raidCombatVersion ?? 0) < 3 && (
          <path d={'M' + center + ' ' + PIT_TOP + 'V' + (PIT_BOT - 10) + 'm-8-12 8 12 8-12'} strokeWidth="4" />
        )}
      </g>
    );
  }
  const sweep = landed ? 90 : (attack.offset * 90) / IMPACT;
  return (
    <g
      data-attack="saw"
      opacity={opacity}
      transform={'translate(' + boss.x + ' ' + boss.y + ') scale(' + (lane < 4 ? -1 : 1) + ' 1)'}
      aria-label="Saw sweeps a quarter ring"
      stroke={tint}
      fill="none"
    >
      <path
        d="M88 0H246A246 246 0 0 1 0 246V88A88 88 0 0 0 88 0Z"
        fill={tint}
        fillOpacity={landed ? 0.34 : 0.13}
        strokeWidth="2"
      />
      <path d="M237 0A237 237 0 0 1 0 237" strokeDasharray="3 13" strokeWidth="4" />
      <path opacity={(arena.raidCombatVersion ?? 0) < 3 ? 1 : 0} d="M88 0H246" transform={'rotate(' + sweep + ')'} strokeWidth={landed ? 5 : 2} />
    </g>
  );
}
