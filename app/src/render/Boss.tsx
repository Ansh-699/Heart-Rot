/**
 * The Reliquary has eleven atlas cells registered to the program's original world
 * geometry. Each damaged limb swaps to its ash cell and leaves smoke at the wound.
 * The painted atlas lives in `assets/sprites/boss_parts.webp`.
 *
 * Every cell is drawn through a nested `<svg viewBox={atlas cell}>` sized to the part's
 * world box: a crop without a `clipPath`, eleven `<image>`s of one URL, one decoded bitmap.
 * `BOSS_PARTS[i].index` is the `Boss.parts` slot, emitted by the same tool that emits
 * `hitboxes.json` — the file `gen_hitboxes.py` compiles `PART_HITBOXES` from — and the boot
 * check at the bottom proves each drawn box IS its chain box, unit for unit.
 *
 * THE TWO SYSTEMS, deliberately separate:
 *
 *   cosmetic   breathing, eye glow, the open vent's breathe, the fury aura, the lingering
 *              smoke. Pure CSS keyframes on nodes React does not write. They run composited
 *              at 60 fps and NEVER stall waiting for a notification — the boss keeps
 *              breathing through a dead socket.
 *   derived    limbs, shutter, wind-ups, impacts, fury and death. Read from the snapshot. The
 *              resting appearance is a class (so a reload with no animation is still
 *              correct) and the one-shots are `Element.animate()` calls fired on a VALUE
 *              DIFF against the previous snapshot.
 *
 * The diff is what survives the feed: 68.4% of notifications during a fight carry no
 * change and the Magic Router delivers every one of them twice. A duplicate diffs to
 * nothing, so nothing fires — idempotence by construction, with no latch registry, no
 * debounce timer and nothing counting notifications.
 *
 * NOTHING GLOWS THROUGH A FILTER. Fury used to be a `drop-shadow` on the whole shell,
 * re-rasterising the rig every frame of its pulse — and once a part could be a HOLE, the
 * shadow of the living parts bled a red rim into every hole. It is an ember aura UNDER the
 * creature now: one gradient ellipse pulsing in opacity, composited, no filter anywhere on
 * the rig while it fights. The smoke is soft by GRADIENT, not by `filter: blur`: a blurred
 * SVG child is re-rastered on every frame of its drift, `will-change` or not (measured on
 * the framebudget harness, 20 seats, nine parts dead — 27 blurred wisps cost 0.9 ms/frame
 * at 1080p, 3.2 ms at a 4x CPU throttle, and a static blur was still 0.4 ms because the
 * eye and vent keyframes re-raster the breathe layer every frame anyway). So the smoke
 * sits in its own group BESIDE the breathe group — outside the shell's death filter — and
 * carries the `will-change` the seats and the rooms carry: a no-op on a real GPU, 36–85x
 * on software raster (`Arena.tsx`, `SEAT_STYLE`).
 *
 * The wind-up and hit reaction have separate transforms. The confirmed strike
 * briefly overrides the idle joint, which resumes its CSS cycle on recovery.
 *
 *     <g .hr-boss>          translate(boss.x, boss.y), `--shell`, state classes  <- React
 *       <defs>              the aura and smoke gradients
 *       <g .hr-boss-breathe>                                        <- CSS keyframes only
 *         <g .hr-boss-shell>    <- WAAPI `filter` for the death sequence, and nothing else
 *           .hr-boss-aura       the fury light, under the creature. CSS opacity only
 *           <g> translate(anchor) scale(BOSS_SCALE)   <- static, memoised, built once
 *             11 part groups                          <- WAAPI one-shots + .hr-dead
 *           .hr-boss-vent            the open vent's ring, over the core cell. CSS only
 *           .hr-boss-eye x2                                          <- CSS keyframes only
 *       <g .hr-smoke-layer> translate(anchor) scale(BOSS_SCALE), will-change  <- static
 *         one .hr-smoke per part: .hr-smoke-chunk x12  WAAPI burst on the kill;
 *                                 .hr-smoke-wisp x3    CSS drift while dead
 */
import { useEffect, useMemo, useRef } from 'react';

import {
  BULLET_ACTIVE,
  BOSS_ANCHOR_X,
  BOSS_ANCHOR_Y,
  BOSS_SCALE,
  BOSS_SPRITE_H,
  BOSS_SPRITE_W,
  CORE,
  MUZZLES,
  N_PARTS,
  PART_HITBOXES,
  PHASE_FIGHTING,
  PHASE_MUSTERING,
  PHASE_LOBBY,
  PHASE_SETTLING,
  SLAM_PERIOD_TICKS,
  SLAM_TELEGRAPH_TICKS,
  SLAM_VENT_LANE,
  slamLane as landedSlamLane,
  VENT_OPEN,
  VOLLEY_INTERVAL_MS,
  isFurious,
  type ArenaAccount,
  type BossAccount,
  OUTCOME_WIN,
} from '@heartrot/client';

import heartShutter from '../../../assets/sprites/heart-shutter.webp';
import './boss-motion.css';
import { BossEquipment, GateReveal, entranceTick, scheduledWeapon } from './BossEncounter';
import { ASH_DY, ATLAS_H, ATLAS_SCALE, ATLAS_W, BOSS_ATLAS, BOSS_PARTS, EYES_PX, type BossPart } from './boss.gen';
import { ORD_SHATTER, ORD_VENT } from './ordnance.gen';
import { play, speak, VOICE_NAMES, type VoiceName } from './sfx';

/**
 * Which way a limb flinches and breaks off: away from the boss origin, along its own
 * hitbox centre. Derived from the generated table, so it cannot disagree with where the
 * chain says the part is. Expressed as a unit vector; callers scale it in SPRITE pixels,
 * because the part groups live inside the `scale(BOSS_SCALE)` group.
 */
const OUTWARD: readonly (readonly [number, number])[] = PART_HITBOXES.map((r) => {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const d = Math.hypot(cx, cy) || 1;
  return [cx / d, cy / d] as const;
});

/** The vent, from the squared radius the chain compares against. Never a literal. */
const CORE_R = Math.sqrt(CORE.radiusSq);

// Split the shutter before translating each leaf. The fixed outer windows keep the
// retracting metal inside the heart chamber. The underlying ruby stays at its chain box.
const SHUTTER_SIZE = 260;
const SHUTTER_SEAM = 135;
const CORE_SHUTTER = (
  <svg className="hr-core-shutter" x={CORE.x - CORE_R} y={CORE.y - CORE_R}
    width={2 * CORE_R + 1} height={2 * CORE_R + 1} viewBox={`0 0 ${SHUTTER_SIZE} ${SHUTTER_SIZE}`} aria-hidden="true">
    {[0, SHUTTER_SEAM].map((x) => {
      const w = x === 0 ? SHUTTER_SEAM : SHUTTER_SIZE - x;
      const retract = x === 0 ? -w : w;
      return (
        <svg key={x} x={x} width={w} height={SHUTTER_SIZE} viewBox={`0 0 ${w} ${SHUTTER_SIZE}`} overflow="hidden">
          <g className="hr-core-guard" style={{ '--retract': `${retract}px` } as React.CSSProperties}>
            <svg width={w} height={SHUTTER_SIZE} viewBox={`${x} 0 ${w} ${SHUTTER_SIZE}`} overflow="hidden">
              <image href={heartShutter} width={SHUTTER_SIZE} height={SHUTTER_SIZE} />
            </svg>
          </g>
        </svg>
      );
    })}
  </svg>
);

type SlamJoint = 'vent' | 'mace' | 'claws';

function slamJoint(lane: number): SlamJoint {
  if (lane === SLAM_VENT_LANE) return 'vent';
  return lane < SLAM_VENT_LANE ? 'mace' : 'claws';
}

// Torso and hand strikes have a fast contact frame followed by a slower settling motion.
// The enclosing pose layer still owns the wind-up. Each reaction ends at its resting pose.
function strikeFrames(contact: string, rebound: string): Keyframe[] {
  return [
    { transform: 'none', offset: 0, easing: 'cubic-bezier(.5,0,.9,1)' },
    { transform: contact, offset: 0.18, easing: 'cubic-bezier(.12,.7,.35,1)' },
    { transform: rebound, offset: 0.57, easing: 'ease-in-out' },
    { transform: 'none', offset: 1 },
  ];
}

const SLAM_STRIKE = {
  mace: strikeFrames('translate(-3px, 7px) rotate(-12deg)', 'translate(0, -2px) rotate(3deg)'),
  claws: strikeFrames('translate(3px, 6px) rotate(13deg)', 'translate(0, -2px) rotate(-4deg)'),
  vent: strikeFrames('translate(0, 4px) scale(.98, 1.045)', 'translate(0, -1px) scale(1.012, .99)'),
};
const HEAD_RECOIL = {
  wolf_l: strikeFrames('translate(1px, -3px) rotate(4deg)', 'rotate(-1.4deg)'),
  beast_r: strikeFrames('translate(-1px, -4px) rotate(-5deg)', 'rotate(2deg)'),
  crown: strikeFrames('translate(0, -3px) rotate(-2deg)', 'translate(0, 1px) rotate(1deg)'),
};
const THORN_KICK = strikeFrames('translate(0, -5px) scaleY(.89)', 'translate(0, 1px) scaleY(1.035)');

/** Only a shot observed on a muzzle can kick that thorn. Reject a moving bullet at
 * its expected position. Across a gap, also reject a possible fly-by from another
 * emitter that could have spawned after the previous snapshot. */
function firedThorns(before: ArenaAccount, arena: ArenaAccount, boss: BossAccount): number {
  const elapsed = arena.tick - before.tick;
  let mask = 0;
  for (let i = 0; i < arena.bullets.length; i++) {
    const shot = arena.bullets[i]!;
    if (shot.active !== BULLET_ACTIVE) continue;
    const prev = before.bullets[i];
    if (prev?.active === BULLET_ACTIVE && prev.dx === shot.dx && prev.dy === shot.dy
        && prev.x + elapsed * prev.dx === shot.x && prev.y + elapsed * prev.dy === shot.y) continue;
    const x = shot.x - boss.x;
    const y = shot.y - boss.y;
    const muzzle = MUZZLES.find((m) => m.x === x && m.y === y);
    if (!muzzle || !boss.parts[muzzle.part] || (mask & (1 << muzzle.part))) continue;
    if (elapsed > 1 && MUZZLES.some((m) => {
      const ticks = shot.dx !== 0 ? (x - m.x) / shot.dx : (y - m.y) / shot.dy;
      return Number.isInteger(ticks) && ticks > 0 && ticks < elapsed
        && m.x + ticks * shot.dx === x && m.y + ticks * shot.dy === y;
    })) continue;
    mask |= 1 << muzzle.part;
  }
  return mask;
}

export type BossImpact = { lane: number | null; thorns: number };
const QUIET: BossImpact = { lane: null, thorns: 0 };

/** The same observed landing drives the floor, audio, muzzle flash and body. Losing
 * a warning because the hand broke or the fight ended cannot create an impact. */
export function bossImpact(before: ArenaAccount, warnedLane: number | null, arena: ArenaAccount, boss: BossAccount): BossImpact {
  const elapsed = arena.tick - before.tick;
  if (elapsed <= 0 || before.incarnation !== arena.incarnation
      || before.phase !== PHASE_FIGHTING || arena.phase !== PHASE_FIGHTING) return QUIET;
  let lane: number | null = null;
  if (warnedLane !== null && elapsed <= SLAM_TELEGRAPH_TICKS && arena.tick % SLAM_PERIOD_TICKS === 0
      && landedSlamLane(arena.affixSeed, arena.tick, boss) === warnedLane) lane = warnedLane;
  return { lane, thorns: firedThorns(before, arena, boss) };
}

export function animateBossImpact(root: SVGGElement, boss: BossAccount, { lane, thorns }: BossImpact): void {
  const react = (part: string, frames: Keyframe[], duration: number, id: string): void => {
    const cell = BOSS_PARTS.find((p) => p.name === part);
    if (!cell || (cell.index !== null && !boss.parts[cell.index])) return;
    root.querySelector(`[data-part="${part}"] .hr-boss-idle`)?.animate(frames, { duration, id });
  };
  if (lane !== null) {
    const joint = slamJoint(lane);
    react(joint === 'vent' ? 'torso' : joint, SLAM_STRIKE[joint], 370, 'hr-slam-impact');
  }
  if (thorns !== 0) {
    const heads = new Set<keyof typeof HEAD_RECOIL>(['crown']);
    for (const m of MUZZLES) {
      if (!(thorns & (1 << m.part))) continue;
      react(`thorn${m.part}`, THORN_KICK, 270, 'hr-volley-recoil');
      heads.add(m.x < 0 ? 'wolf_l' : 'beast_r');
    }
    for (const name of heads) react(name, HEAD_RECOIL[name], 310, 'hr-volley-recoil');
  }
}

/**
 * The eye pair, from the generator's own crop coordinates, converted through the
 * generated anchor and scale rather than through a copied number. The painting already
 * lights them; these are the pulse on top.
 */
const EYE_R = 1.75 * BOSS_SCALE;
const EYES: readonly (readonly [number, number])[] = EYES_PX.map(([sx, sy]): readonly [number, number] => [
  sx * BOSS_SCALE + BOSS_ANCHOR_X,
  sy * BOSS_SCALE + BOSS_ANCHOR_Y,
]);

/**
 * The fury aura's seat: the torso cell, the one part that is never destroyed, so the
 * light always has a body over it. Read off the generated rig, never typed.
 */
const TORSO = BOSS_PARTS.find((p) => p.name === 'torso');
if (TORSO === undefined) throw new Error('Boss: boss.gen.ts rigs no torso to seat the fury aura on');
/** The nine destructible parts by their `Boss.parts` slot, for the cell swap on death. */
const PART_BY_INDEX: readonly (BossPart | undefined)[] = Array.from({ length: 9 }, (_, i) =>
  BOSS_PARTS.find((p) => p.index === i),
);
const AURA = {
  cx: (TORSO.cx + TORSO.w / 2) * BOSS_SCALE + BOSS_ANCHOR_X,
  cy: (TORSO.cy + TORSO.h / 2) * BOSS_SCALE + BOSS_ANCHOR_Y,
  rx: TORSO.w * 0.75 * BOSS_SCALE,
  ry: TORSO.h * 0.6 * BOSS_SCALE,
};

/**
 * Cosmetic durations, in ms. The first three match no game duration — there is no chain
 * beat for a flinch — so they are typed, and none may ever reach the chain.
 *
 * The death sequence is the exception and is now derived: `PHASE_SETTLING` has no bounded
 * on-chain length (it ends when `settle` is called, not on a timer), so the honest bound
 * is the fight's own slowest beat, one volley period. Mirrored from
 * `tick.rs::VOLLEY_INTERVAL_TICKS` through `@heartrot/client` rather than typed, so it
 * still matches the volley the first time anyone tunes balance. `deathMs` stays a prop.
 */
const FLINCH_MS = 180;

/** The vent's ring on a core hit: two frames, out and gone, `fill: 'none'`. */
const VENT_KEYFRAMES: Keyframe[] = [
  { opacity: 1, transform: 'translateX(0)' },
  { opacity: 1, transform: `translateX(${-ORD_VENT.w * ORD_VENT.frames}px)` },
];
const VENT_TIMING: KeyframeAnimationOptions = { duration: 220, easing: `steps(${ORD_VENT.frames})` };
/** The core bursting on the kill: six frames through the vent's window, then nothing —
 *  the corpse's charred core is what remains. Reduced motion holds the last frame for the
 *  same window: the burst as a state, not a strip. */
const SHATTER_MS = 420;
const SHATTER_KEYFRAMES: Keyframe[] = [
  { opacity: 1, transform: 'translateX(0)' },
  { opacity: 1, transform: `translateX(${-ORD_SHATTER.w * ORD_SHATTER.frames}px)` },
];
const SHATTER_STILL: Keyframe = { opacity: 1, transform: `translateX(${-ORD_SHATTER.w * (ORD_SHATTER.frames - 1)}px)` };
const BREAK_MS = 520;
/** Between one limb tearing off and the next, in the death — ten limbs in 1.4 s. */
const DEATH_STAGGER_MS = 140;
const BURST_MS = 900;
const DEATH_MS = VOLLEY_INTERVAL_MS;

/** Sprite pixels a limb moves. One is `BOSS_SCALE` arena units inside the scaled group. */
const FLINCH_PX = 2;
const BREAK_PX = 7;

/**
 * The smoke, in sprite pixels: the reference's flying chunks scatter 20–60 out from the
 * wound with a little lift, doubling in size as they thin out; three wisps stay behind.
 * Two purples, the reference's — the dark of the cloud and the lit edge of it — each a
 * radial gradient (`hr-smoke-0/1`), which is what makes every chunk and wisp soft-edged
 * with no filter in the tree.
 */
const CHUNKS = 12;
const CHUNK_R = [6, 16] as const;
const CHUNK_THROW = [20, 60] as const;
const CHUNK_LIFT = 18;
const WISPS = 3;
const SMOKE_INK = ['#2a1230', '#4a1f52'] as const;

/**
 * The corpse: opaque, drained and dark. One string, used by the death sequence's end
 * frame, so the creature burns out in place rather than fading — a corpse that stays is
 * the read that the raid won. Petrified, not black: the limbs average 40 of 255 (measured
 * over the atlas — mace 39, claws 42, crown 44), so `brightness(0.25)` was a hole.
 */
const CHARRED = 'grayscale(1) brightness(1.15) contrast(0.85) sepia(0.35)';

/**
 * The open vent's ring width, as a ratio of the generated `CORE_R`. A ratio and never a
 * length: `CORE_R` is derived from `CORE.radiusSq` and a literal would go stale the moment
 * the chain retunes the vent. A stroke is centred on its path, so the ring's midline is
 * still the exact circle the chain raycasts.
 *
 * A sixth of the 0.15 it shipped at. At 0.15 with a 26 px glow and a scale pulse the ring
 * was the brightest thing on screen, and the player's report called it "this flash light"
 * and asked what it was for. Its only job is to mark the circle the chain raycasts once
 * the vent is open; a hairline does that.
 */
const RING_RATIO = 0.025;

/** Checked at fire time, not held in state: it is always current and costs one line. */
function reduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// ---------------------------------------------------------------------------
// Style
//
// Every rule here is compositor work on a node React does not touch. `--shell` is the
// shell fraction, published by the one React-written node and inherited downward, so the
// breathing quickens and the eyes redden as the creature is stripped — at no extra cost
// and with no JS in the loop. The smoke's rules live in styles.css ("smoke"), beside the
// rooms' light, because they are the same vocabulary.
// ---------------------------------------------------------------------------

const CSS = `
.hr-boss-breathe {
  transform-box: fill-box;
  transform-origin: 50% 75%;
  animation: hr-boss-breathe calc(3.4s * (0.5 + var(--shell, 1) * 0.5)) ease-in-out infinite;
}
/* Twice as fast under either red state: the six-minute timeout (.hr-enraged, ends the
   fight) and fury (.hr-fury, the last fifth of the fight HP). Same breath, because a
   player reads "faster" and not which rule made it so. */
.hr-enraged .hr-boss-breathe, .hr-fury .hr-boss-breathe {
  animation-duration: calc(1.7s * (0.5 + var(--shell, 1) * 0.5));
}
/* Never below 1: the rig grows over its own painted-out hole and shrinks back onto it;
   under 1 the two-pixel ring of cloned floor around the cut would show. */
@keyframes hr-boss-breathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.014); } }

.hr-boss-eye {
  fill: color-mix(in srgb, #ff5c4a calc((1 - var(--shell, 1)) * 100%), #9fe8ff);
  transform-box: fill-box;
  transform-origin: center;
  animation: hr-boss-eye 1.9s ease-in-out infinite;
}
.hr-boss-eye:nth-of-type(2) { animation-delay: -0.35s; }
.hr-enraged .hr-boss-eye, .hr-fury .hr-boss-eye { fill: var(--ember, #ff5a4a); }
@keyframes hr-boss-eye {
  0%, 100% { opacity: 0.55; transform: scale(1); }
  50%      { opacity: 1;    transform: scale(1.25); }
}

/* Fury: an ember light under the creature, pulsing at the furious volley's own beat
   (1.6 s). Opacity on one gradient ellipse, so it composites; no filter on the rig. The
   resting rule is what reduced motion keeps. */
.hr-boss-aura { opacity: 0; }
.hr-fury .hr-boss-aura { animation: hr-fury-aura 1.6s ease-in-out infinite; }
@keyframes hr-fury-aura { 0%, 100% { opacity: 0.45; } 50% { opacity: 0.85; } }

/* The ash cell stays inside the original hitbox and the wound emits smoke. */
.hr-boss-part.hr-dead { opacity: 0.96; }

/* The shutters cover the ruby while the vent is sealed. When the chamber opens,
   the hairline follows the exact radius the program raycasts. */
.hr-boss-vent {
  fill: none;
  stroke: var(--cyan, #6fe3ff);
  stroke-opacity: 0;
  stroke-width: calc(var(--core-r) * ${RING_RATIO});
  transition: stroke-opacity 0.4s ease-out;
}
.hr-vent-open .hr-boss-vent {
  stroke-opacity: 0.5;
  filter: drop-shadow(0 0 6px var(--cyan, #6fe3ff));
  animation: hr-boss-vent 2.8s ease-in-out infinite;
}
@keyframes hr-boss-vent { 0%, 100% { opacity: 1; } 50% { opacity: 0.7; } }

@media (prefers-reduced-motion: reduce) {
  .hr-boss-breathe, .hr-boss-eye, .hr-vent-open .hr-boss-vent, .hr-fury .hr-boss-aura { animation: none; }
  .hr-fury .hr-boss-aura { opacity: 0.6; }
}
`;

// ---------------------------------------------------------------------------

export interface BossProps {
  arena: ArenaAccount;
  boss: BossAccount;
  slamLane?: number | null;
  aimingVolley?: boolean;
  /**
   * Length of the death sequence. Cosmetic and unbounded on chain, so it has a default
   * Defaults to `VOLLEY_INTERVAL_MS` — the fight's own slowest beat — because `SETTLING`
   * has no bounded on-chain duration to derive one from.
   */
  deathMs?: number;
}

/**
 * Which of the boss's five recorded lines speaks at which moment. A table, so re-dealing a
 * line to a different moment is one edit here and no asset moves. The clips are named for
 * where they came from (`sfx.ts::VoiceName`), deliberately not for these moments.
 *
 * The three beats interrupt whatever taunt is speaking; everything else is the taunt
 * clock below.
 */
const VOICE = {
  wakes: 'boss-new1',
  fury: 'boss-07',
  dies: 'boss-08',
} as const;

/**
 * Between the beats the boss taunts on a clock: one line every 5–10 s of the fight, drawn
 * from the whole pool with no immediate repeat ("make boss say line after every 5-10sec").
 * Wall-clock, deliberately: this is presentation, not a rule, and a taunt cadence tied to
 * the crank would stutter with the feed. `speak` still refuses a taunt that would land on
 * top of a beat, so the cadence yields to the fight rather than the other way round.
 */
const TAUNT_MIN_MS = 5_000;
const TAUNT_MAX_MS = 10_000;

function nextTaunt(last: VoiceName | null): VoiceName {
  const pool = VOICE_NAMES.filter((v) => v !== last);
  return pool[Math.floor(Math.random() * pool.length)] ?? VOICE_NAMES[0]!;
}

/**
 * The burst's chunks, per part: a fixed scatter, so the same kill always looks the same
 * and nothing is drawn at random per frame. Golden-angle headings, so twelve never clump.
 */
function chunkFlight(i: number): { dx: number; dy: number; r: number } {
  const a = i * 2.399963;
  const d = CHUNK_THROW[0] + ((i * 17) % (CHUNK_THROW[1] - CHUNK_THROW[0]));
  return { dx: Math.cos(a) * d, dy: Math.sin(a) * d - CHUNK_LIFT, r: CHUNK_R[0] + ((i * 5) % (CHUNK_R[1] - CHUNK_R[0])) };
}

export function Boss({ arena, boss, slamLane = null, aimingVolley = false, deathMs = DEATH_MS }: BossProps) {
  const shellRef = useRef<SVGGElement | null>(null);
  const partRefs = useRef<(SVGGElement | null)[]>([]);
  const smokeRefs = useRef<(SVGGElement | null)[]>([]);
  const deathTimers = useRef<number[]>([]);
  useEffect(() => () => {
    for (const t of deathTimers.current) window.clearTimeout(t);
  }, []);
  /** The last snapshot actually consumed. Every one-shot below is a diff against it. */
  const prev = useRef<{ parts: number[]; phase: number; tick: number; vent: number; fury: boolean; core: number } | null>(null);
  /** The vent's ring strip, played on every core hit. */
  const ventRing = useRef<SVGUseElement | null>(null);
  /** The shatter strip, played once on the kill. */
  const shatter = useRef<SVGUseElement | null>(null);

  // A chain fact, derived and never stored: `Boss::is_furious` on the same integers the
  // crank halves the volley on. FIGHTING-gated so a settling corpse at 0 % fight HP and a
  // mustering boss are never furious, whatever the shell reads.
  const furious = arena.phase === PHASE_FIGHTING && isFurious(boss, arena.raidSize, arena.difficulty);

  // Eleven static cells, and the smoke for the nine the chain can destroy. Built once,
  // never re-rendered: the dead state, the flinches, the bursts and the death sequence
  // are all applied imperatively to these nodes, so a 10 Hz account stream never walks
  // this subtree.
  const art = useMemo(
    () => (
      <g transform={`translate(${BOSS_ANCHOR_X} ${BOSS_ANCHOR_Y}) scale(${BOSS_SCALE})`}>
        {BOSS_PARTS.map((p) => {
          const i = p.index;
          return (
            <g
              key={p.name}
              className="hr-boss-part"
              data-part={p.name}
              // fill-box + an explicit origin, or a part-local scale or rotate resolves
              // against the root viewBox and flings the limb off-canvas. Measured.
              style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
              ref={
                i === null
                  ? undefined
                  : (el) => {
                      partRefs.current[i] = el;
                    }
              }
            >
              {/* The fixed outer window keeps a raised hand inside its chain hitbox.
                  A hit, an attack pose, and idle motion each own a separate transform. */}
              <svg x={p.cx} y={p.cy} width={p.w} height={p.h} viewBox={`0 0 ${p.w} ${p.h}`} overflow="hidden">
                <g className="hr-boss-pose">
                  <g className="hr-boss-idle">
                    <svg
                      className="hr-boss-cell"
                      width={p.w}
                      height={p.h}
                      viewBox={`${p.ax} ${p.ay} ${p.w * ATLAS_SCALE} ${p.h * ATLAS_SCALE}`}
                    >
                      <image href={BOSS_ATLAS} width={ATLAS_W} height={ATLAS_H} style={{ imageRendering: 'auto' }} />
                    </svg>
                  </g>
                </g>
              </svg>
            </g>
          );
        })}
      </g>
    ),
    [],
  );
  const smoke = useMemo(
    () => (
      <g
        className="hr-smoke-layer"
        transform={`translate(${BOSS_ANCHOR_X} ${BOSS_ANCHOR_Y}) scale(${BOSS_SCALE})`}
        style={{ willChange: 'transform' }}
      >
        {BOSS_PARTS.map((p) => {
          const i = p.index;
          if (i === null) return null;
          const cx = p.cx + p.w / 2;
          const cy = p.cy + p.h / 2;
          return (
            <g
              key={p.name}
              className="hr-smoke"
              ref={(el) => {
                smokeRefs.current[i] = el;
              }}
            >
              {Array.from({ length: CHUNKS }, (_, k) => (
                <circle
                  key={k}
                  className="hr-smoke-chunk"
                  cx={cx}
                  cy={cy}
                  r={chunkFlight(k).r}
                  fill={`url(#hr-smoke-${k % 2})`}
                />
              ))}
              {Array.from({ length: WISPS }, (_, k) => (
                <ellipse
                  key={k}
                  className="hr-smoke-wisp"
                  cx={cx + (k - 1) * p.w * 0.18}
                  cy={cy + (k % 2 ? -1 : 1) * p.h * 0.1}
                  rx={Math.max(10, p.w * 0.3)}
                  ry={Math.max(7, p.h * 0.22)}
                  fill={`url(#hr-smoke-${k % 2})`}
                />
              ))}
            </g>
          );
        })}
      </g>
    ),
    [],
  );

  // The taunt clock runs only while the fight does. Keyed on the phase alone so a
  // notification that changes nothing else never re-arms it, and cleared on the way out so
  // a settled arena — or an unmounted room — never speaks.
  const fighting = arena.phase === PHASE_FIGHTING;
  const slain = arena.phase === PHASE_SETTLING && arena.outcome === OUTCOME_WIN;
  useEffect(() => {
    if (!fighting) return;
    let last: VoiceName | null = null;
    let timer = 0;
    const arm = (): void => {
      timer = window.setTimeout(() => {
        last = nextTaunt(last);
        speak(last);
        arm();
      }, TAUNT_MIN_MS + Math.random() * (TAUNT_MAX_MS - TAUNT_MIN_MS));
    };
    arm();
    return () => window.clearTimeout(timer);
  }, [fighting]);

  useEffect(() => {
    const now = { parts: boss.parts.slice(0, N_PARTS), phase: arena.phase, tick: arena.tick, vent: boss.ventOpen, fury: furious, core: boss.coreHp };
    const was = prev.current;
    prev.current = now;
    // The core took one: the vent rings in its own cyan. `tools/gen_ordnance.py`'s
    // two-frame strip, stepped across its window; a value diff, so a duplicate
    // notification plays nothing. Not on the kill: the death sequence owns the core then.
    if (was !== null && now.core < was.core && now.core > 0) {
      ventRing.current?.animate(VENT_KEYFRAMES, VENT_TIMING);
    }

    const soft = reduced();
    const at = (i: number): SVGGElement | null => partRefs.current[i] ?? null;
    /** The resting state of one part: the cell shown or gone, its smoke off or lingering. */
    const rest = (i: number, dead: boolean): void => {
      const el = at(i);
      el?.classList.toggle('hr-dead', dead);
      smokeRefs.current[i]?.classList.toggle('is-on', dead);
      // The cell itself: the live row or the ash row of the same atlas, same box.
      const p = PART_BY_INDEX[i];
      const cell = el?.querySelector('.hr-boss-cell');
      if (p !== undefined && cell) {
        cell.setAttribute(
          'viewBox',
          `${p.ax} ${p.ay + (dead ? ASH_DY : 0)} ${p.w * ATLAS_SCALE} ${p.h * ATLAS_SCALE}`,
        );
      }
    };
    /**
     * Burnt off: a flash, a flinch outward, and the limb settles as ash — `rest` has
     * already swapped its cell to the ash row under the flash, so what the flash fades
     * into is the charred limb, in place; the silhouette never opens. The burst is the
     * reference's flying chunks, scattering out of the wound, doubling and fading.
     * No `fill: 'forwards'` on the chunks: they end where their own rule rests
     * (`opacity: 0`, styles.css), and a held fill is twelve Animation objects a kill,
     * kept for the life of the tab because nothing here ever cancels a chunk. Under
     * reduced motion the wisps alone say it, at rest.
     */
    const tear = (i: number): void => {
      const el = at(i);
      if (el === null) return;
      const [ox, oy] = OUTWARD[i] ?? [0, -1];
      play('partBreak');
      rest(i, true);
      el.animate(
        soft
          ? [{ filter: 'brightness(3)' }, { filter: 'none' }]
          : [
              { offset: 0, transform: 'none', filter: 'brightness(3)' },
              {
                offset: 0.35,
                transform: `translate(${ox * BREAK_PX}px, ${oy * BREAK_PX}px) rotate(${ox * 4}deg)`,
                filter: 'brightness(2)',
              },
              { offset: 1, transform: 'none', filter: 'none' },
            ],
        { duration: BREAK_MS, easing: 'ease-out' },
      );
      if (soft) return;
      const chunks = smokeRefs.current[i]?.querySelectorAll<SVGCircleElement>('.hr-smoke-chunk') ?? [];
      chunks.forEach((c, k) => {
        const { dx, dy } = chunkFlight(k);
        c.animate(
          [
            { transform: 'translate(0px, 0px) scale(1)', opacity: 0.95 },
            { transform: `translate(${dx}px, ${dy}px) scale(2)`, opacity: 0 },
          ],
          { duration: BURST_MS, easing: 'cubic-bezier(0.1, 0.8, 0.3, 1)' },
        );
      });
    };

    // First snapshot: adopt the resting appearance, play nothing. A page loaded onto a
    // half-stripped boss must show a half-stripped boss, not nine bursts of smoke.
    if (was === null) {
      for (let i = 0; i < N_PARTS; i++) rest(i, slain || now.parts[i] === 0);
      return;
    }

    for (let i = 0; i < N_PARTS; i++) {
      const before = was.parts[i] ?? 0;
      const after = now.parts[i] ?? 0;
      // The duplicate-proof line: an unchanged value is not an event. A byte-identical
      // payload — which is what a doubled delivery is — reaches here and does nothing.
      if (after === before) continue;
      const el = at(i);
      if (el === null) continue;
      const [ox, oy] = OUTWARD[i] ?? [0, -1];

      if (after > before) {
        // A new incarnation refilled the shell. The cell comes back, the smoke clears,
        // and a death still tearing limbs off stops where it is.
        for (const t of deathTimers.current) window.clearTimeout(t);
        deathTimers.current = [];
        rest(i, false);
        for (const a of el.getAnimations()) a.cancel();
        continue;
      }

      if (after === 0) {
        tear(i);
        continue;
      }

      // Damage. Fire-and-forget: no rAF, no state, no re-render, and it stacks rather than
      // fighting another writer for one `style.transform`.
      el.animate(
        [
          { offset: 0, transform: 'none', filter: 'none' },
          soft
            ? { offset: 0.15, transform: 'none', filter: 'brightness(2.2)' }
            : {
                offset: 0.15,
                transform: `translate(${ox * FLINCH_PX}px, ${oy * FLINCH_PX}px)`,
                filter: 'brightness(2.2)',
              },
          { offset: 1, transform: 'none', filter: 'none' },
        ],
        { duration: FLINCH_MS, easing: 'ease-out' },
      );
    }

    // The vent opening is one edge of one byte; the ring's own transition is the visual.
    if (was.vent !== VENT_OPEN && now.vent === VENT_OPEN) {
      play('ventOpen');
    }
    // Fury is the same shape: one edge of one derived bit, the class is the visual and
    // the roar is the one-shot. A reload onto a furious boss lands on the first-snapshot
    // return above and shows the aura without the roar.
    if (!was.fury && now.fury) {
      play('fury');
      speak(VOICE.fury, true);
    }
    // The boss speaks on the tick it wakes — MUSTERING → FIGHTING is the crank's flip and
    // the one edge every raider sees at the same time — and on the tick the fight ends
    // with its core gone. A wipe or an enrage ends the fight through the same phase
    // change; the death line is only for the raid that actually killed it.
    if (was.phase === PHASE_MUSTERING && now.phase === PHASE_FIGHTING
        && ((arena.raidCombatVersion ?? 0) < 2 || (now.tick - was.tick <= 3 && document.visibilityState === 'visible'))) {
      speak(VOICE.wakes, true);
    }
    // `arena.outcome`, not `boss.coreHp`: the kill lands as two notifications, and when
    // the arena's arrives first the boss in hand still has the core it had a tick ago.
    // The outcome byte is written with the phase, in the same payload as the edge.
    const shell = shellRef.current;
    if (shell === null) return;

    if (was.phase === PHASE_FIGHTING && slain) {
      speak(VOICE.dies, true);
      shell.animate([{ filter: 'brightness(3)' }, { filter: CHARRED }], {
        duration: deathMs,
        easing: 'ease-in',
      });
      shatter.current?.animate(
        soft ? [SHATTER_STILL, SHATTER_STILL] : SHATTER_KEYFRAMES,
        { duration: SHATTER_MS, easing: soft ? 'linear' : `steps(${ORD_SHATTER.frames})` },
      );
      let k = 0;
      for (let i = 0; i < N_PARTS; i++) {
        if ((now.parts[i] ?? 0) === 0) continue;
        deathTimers.current.push(window.setTimeout(() => tear(i), DEATH_STAGGER_MS * k++));
      }
    }

    // Back to the lobby: the next incarnation reforms. Release everything the death
    // sequence is holding, on the shell, the limbs and their smoke.
    if (was.phase !== PHASE_LOBBY && now.phase === PHASE_LOBBY) {
      for (const t of deathTimers.current) window.clearTimeout(t);
      deathTimers.current = [];
      for (const a of shell.getAnimations()) a.cancel();
      for (let i = 0; i < N_PARTS; i++) {
        const el = at(i);
        if (el === null) continue;
        rest(i, false);
        for (const a of el.getAnimations()) a.cancel();
      }
    }
  });

  // The shell fraction the cosmetic layer reads. `partsMax` is the incarnation's own
  // ceiling, so this stays 1..0 however the boss is scaled up.
  let live = 0;
  let full = 0;
  for (let i = 0; i < N_PARTS; i++) {
    live += boss.parts[i] ?? 0;
    full += boss.partsMax[i] ?? 0;
  }
  const shell = full > 0 ? live / full : 0;
  // A chain fact, read and never timed client-side. `enrageAtTick` is 0 until the fight
  // actually begins, so the zero test is what stops an enrage read during the muster.
  const enraged = arena.enrageAtTick !== 0 && arena.tick >= arena.enrageAtTick;
  const entrance = entranceTick(arena);
  const softMotion = reduced();
  const intro = entrance !== null;
  const pose = intro && softMotion ? (entrance < 10 ? 0 : entrance < 20 ? 14 : 26) : entrance ?? 30;
  const emerge = Math.max(0, Math.min(1, (pose - 4) / 18));
  const plant = pose >= 21 && pose < 29 ? Math.sin((pose - 21) * Math.PI / 8) : 0;
  const reach = Math.sin(Math.max(0, Math.min(1, (pose - 4) / 19)) * Math.PI);
  const gear = (arena.raidCombatVersion ?? 0) >= 3 ? scheduledWeapon(arena) : null;
  const windingUp = slamLane === null ? undefined : slamJoint(slamLane);

  return (
    <g
      className={`hr-boss${boss.ventOpen === VENT_OPEN ? ' hr-vent-open' : ''}${enraged ? ' hr-enraged' : ''}${furious ? ' hr-fury' : ''}`}
      data-fighting={fighting || undefined}
      data-slain={slain || undefined}
      data-slam={windingUp}
      data-weapon-motion={gear ? `${gear.index === 0 ? 'saw' : 'hook'}-${gear.offset < 10 ? 'brace' : gear.offset <= 15 ? 'strike' : 'recover'}` : undefined}
      data-volley={aimingVolley || undefined}
      style={{ '--shell': shell } as React.CSSProperties}
      transform={`translate(${boss.x} ${boss.y})`}
    >
      <style>{CSS}</style>
      <defs>
        {/* The aura: ember at the core, gone by the edge. The smoke: two purples, soft-edged
            by the gradient itself so no chunk or wisp ever needs a blur filter. */}
        <radialGradient id="hr-aura-grad">
          <stop offset="0" stopColor="var(--ember, #ff5a4a)" stopOpacity={0.55} />
          <stop offset="0.6" stopColor="var(--ember, #ff5a4a)" stopOpacity={0.18} />
          <stop offset="1" stopColor="var(--ember, #ff5a4a)" stopOpacity={0} />
        </radialGradient>
        {SMOKE_INK.map((ink, k) => (
          <radialGradient key={ink} id={`hr-smoke-${k}`}>
            <stop offset="0" stopColor={ink} stopOpacity={0.95} />
            <stop offset="0.6" stopColor={ink} stopOpacity={0.75} />
            <stop offset="1" stopColor={ink} stopOpacity={0} />
          </radialGradient>
        ))}
      </defs>
      <g className="hr-boss-arrival" data-entrance={intro ? pose : undefined} style={intro ? {
        '--reach': (reach * 11) + 'deg',
        '--reach-y': (-reach * 6 + plant * 3) + 'px',
        opacity: .22 + .78 * emerge,
        transform: 'translateY(' + (-26 * (1 - emerge) + 3 * plant) + 'px) scale(' + (.94 + .06 * emerge) + ', ' + (.95 + .05 * emerge - .025 * plant) + ')',
      } as React.CSSProperties : undefined}>
      <g className="hr-boss-breathe">
        <g ref={shellRef} className="hr-boss-shell" style={slain ? { filter: CHARRED } : undefined}>
          <ellipse className="hr-boss-aura" cx={AURA.cx} cy={AURA.cy} rx={AURA.rx} ry={AURA.ry} fill="url(#hr-aura-grad)" />
          {art}
          {CORE_SHUTTER}
          {!slain && <BossEquipment arena={arena} reduced={softMotion} />}
          {/* The vent ring, at exactly the circle the chain raycasts. A literal here would
              make the drawn vent and the hit vent two different circles. Its two states
              live in the CSS above, never in attributes here; `--core-r` is published
              rather than typed so the ring width can be a ratio of the radius the chain
              owns. */}
          <circle
            className="hr-boss-vent"
            style={{ '--core-r': CORE_R } as React.CSSProperties}
            cx={CORE.x}
            cy={CORE.y}
            r={CORE_R}
          />
          {EYES.map(([x, y]) => (
            <circle key={x} className="hr-boss-eye" cx={x} cy={y} r={EYE_R} />
          ))}
          <svg x={CORE.x - ORD_VENT.w / 2} y={CORE.y - ORD_VENT.h / 2} width={ORD_VENT.w} height={ORD_VENT.h} aria-hidden="true">
            <use ref={ventRing} href="#ord-vent" width={ORD_VENT.w * ORD_VENT.frames} height={ORD_VENT.h} style={{ opacity: 0 }} />
          </svg>
        </g>
      </g>
      </g>
      {intro && <GateReveal tick={pose}/>}
      {/* Beside the breathe group, not inside it: the corpse's charring filter never
          touches it, and it does not breathe with the body it left. */}
      {smoke}
      {/* The shatter, outside the shell for the same reason: the burst is not charred with
          the body it leaves. The vent ring's window, centred on the core. */}
      <svg x={CORE.x - ORD_SHATTER.w / 2} y={CORE.y - ORD_SHATTER.h / 2} width={ORD_SHATTER.w} height={ORD_SHATTER.h} aria-hidden="true">
        <use ref={shatter} href="#ord-shatter" width={ORD_SHATTER.w * ORD_SHATTER.frames} height={ORD_SHATTER.h} style={{ opacity: 0 }} />
      </svg>
    </g>
  );
}

// ---------------------------------------------------------------------------
// Boot check
//
// Every failure here is silent and catastrophic on screen: a cell outside the atlas draws
// nothing and throws nothing; a part whose index moved breaks the WRONG limb off; a drawn
// box that is not its chain box is an arrow stopping on bare stone while the chain scores
// the damage. `boss.gen.ts` and `hitboxes.ts` are two emissions of one JSON, and this is
// where a stale one of them is caught — at import, not three layers down.
// ---------------------------------------------------------------------------

{
  const seen = new Set<number>();
  for (const p of BOSS_PARTS) {
    if (p.cx < 0 || p.cy < 0 || p.cx + p.w > BOSS_SPRITE_W || p.cy + p.h > BOSS_SPRITE_H) {
      throw new Error(`Boss: "${p.name}" lies outside the ${BOSS_SPRITE_W}x${BOSS_SPRITE_H} sprite canvas`);
    }
    if (p.ax + p.w * ATLAS_SCALE > ATLAS_W || p.ay + ASH_DY + p.h * ATLAS_SCALE > ATLAS_H) {
      throw new Error(`Boss: "${p.name}" reaches outside the ${ATLAS_W}x${ATLAS_H} atlas`);
    }
    if (p.index === null) continue;
    if (seen.has(p.index)) throw new Error(`Boss: two parts claim Boss.parts[${p.index}]`);
    seen.add(p.index);
    const r = PART_HITBOXES[p.index];
    if (
      r === undefined ||
      r.x !== p.cx * BOSS_SCALE + BOSS_ANCHOR_X ||
      r.y !== p.cy * BOSS_SCALE + BOSS_ANCHOR_Y ||
      r.w !== p.w * BOSS_SCALE ||
      r.h !== p.h * BOSS_SCALE
    ) {
      throw new Error(`Boss: "${p.name}" is drawn where the chain does not hit it — re-run tools/gen_boss.py and tools/gen_hitboxes.py`);
    }
  }
  if (seen.size !== N_PARTS) throw new Error(`Boss: the atlas rigs ${seen.size} parts, N_PARTS is ${N_PARTS}`);
  // The vent ring is a ratio of the chain's own radius. A retune that took `CORE.radiusSq`
  // to 0 would silently delete the open-vent read rather than move it.
  if (!(CORE_R > 0)) throw new Error(`Boss: CORE.radiusSq is ${CORE.radiusSq}; the vent has no radius to ring`);
  if (OUTWARD.length !== N_PARTS) throw new Error('Boss: OUTWARD must cover every part');
  for (const [x, y] of OUTWARD) {
    if (Math.abs(Math.hypot(x, y) - 1) > 0.001) throw new Error(`Boss: [${x},${y}] is not a unit heading`);
  }
}
