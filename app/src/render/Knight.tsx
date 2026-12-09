/**
 * One archer on the existing predicted/interpolated seat. The seat node owns world
 * position. Its children own the one-shot body reactions, facing and foot-planted
 * posture respectively. Travel advances the stride; a confirmed shot, damage,
 * death or session-signed ability interrupts it. Only the local draw previews input.
 */
import { memo, useEffect, useRef, useState, type CSSProperties, type Ref } from 'react';

import { MAP_TILE, MOVE_MS, RAID_EVENTS, decodeAim, shotAdvanced, type PlayerSlot, type ShotTier,
  ZONE_ARENA,
} from '@heartrot/client';

import { dirFromVector, holdMsFor } from '../input/controls';
import {
  KNIGHT_SKINS,
  type Dir,
  type Pose,
  type SkinId,
} from './knights.gen';
import { ORD_LOCK } from './ordnance.gen';
import { play } from './sfx';
import { FACING_UNIT, HP_BAR_W, PAL, SELF_SNAP } from './sprites';
import ranger from './ranger.webp';
import rangerActions from './ranger-actions.webp';
import rangerStride from './ranger-stride.webp';
import './ranger-motion.css';

// Warm the artwork before the first predicted step or shot.
if (typeof Image !== 'undefined') {
  for (const src of [rangerStride, ranger, rangerActions]) new Image().src = src;
}

// ---------------------------------------------------------------------------
// The sprite contract with `tools/gen_knights.py`
// ---------------------------------------------------------------------------

/**
 * `skin_id` is clamped here and this is the **only** place it is read: the program stores
 * `data[1]` verbatim and only the Worker range-checks it, so a session key signing `join`
 * straight against the ER can seat a `skin_id` of 200. An unclamped lookup would throw
 * inside the render of all twenty seats, not just the bad one.
 */
function skinOf(skinId: number): SkinId {
  return (Number.isInteger(skinId) && skinId >= 0 && skinId < KNIGHT_SKINS.length ? skinId : 0) as SkinId;
}

/**
 * Facing is 0..7 clockwise from north. Five directions are authored; the western three
 * are the eastern three mirrored, which the odd canvas makes an exact permutation of
 * columns. `advance` stores the byte verbatim, so every client draws every seat facing
 * the same way — a flip is a fact of the art, never of the walk state.
 */
const DIR_OF: readonly { readonly dir: Dir; readonly flip: boolean }[] = [
  { dir: 'n', flip: false },
  { dir: 'ne', flip: false },
  { dir: 'e', flip: false },
  { dir: 'se', flip: false },
  { dir: 's', flip: false },
  { dir: 'se', flip: true },
  { dir: 'e', flip: true },
  { dir: 'ne', flip: true },
];

function dirOf(facing: number): { readonly dir: Dir; readonly flip: boolean } {
  return DIR_OF[facing] ?? DIR_OF[0]!;
}

/**
 * Paint order for the pit: ascending authoritative `y`, so an archer lower on screen
 * occludes the one behind it. SVG has no `z-index`; document order is the only depth cue a
 * three-quarter view gets.
 *
 * Sorted on the **authoritative** `y`, never the interpolated one — this runs in the React
 * render at notification rate, and sorting a lerping value makes two seats swap order
 * mid-crossing, which flickers. Ties break on `seat` or two archers standing level trade
 * places on every notification.
 */
export function knightDrawOrder(slots: readonly PlayerSlot[]): PlayerSlot[] {
  return slots.filter((s) => s.occupied).sort((a, b) => a.y - b.y || a.seat - b.seat);
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** Feet-level chrome: the shadow, the local ring and the charge arcs sit here. */
const FEET_Y = 20;
/** The wide dark tone under every bright line of local-seat chrome. */
const KEYLINE = '#05060a';
/** Arc radius, and the circumference the dash patterns are cut from. */
const ARC_R = 13;
const ARC_C = 2 * Math.PI * ARC_R;
/** The super arc sits just outside the charge arc, so both stay legible when full. */
const SUPER_ARC_R = ARC_R + 3;
const SUPER_ARC_C = 2 * Math.PI * SUPER_ARC_R;

/**
 * Past this a position change was a teleport, not a walk — a reconcile across a feed
 * stall. Accumulating it would spin the legs for a dozen frames.
 *
 * `Arena.tsx`'s, imported rather than restated: it is the same threshold
 * `predict.ts::teleported` applies to remote seats, and the gait must reset on exactly the
 * gaps the position snaps on or the legs run while the body teleports.
 */
const SNAP = SELF_SNAP;

// ---------------------------------------------------------------------------
// The driver
// ---------------------------------------------------------------------------

/** Everything the animation remembers about one seat between notifications. */
interface Walk {
  zone: number;
  x: number;
  y: number;
  /** Distance travelled since the last teleport. */
  d: number;
  /** The chain's byte, verbatim. `dirOf` turns it into a sheet direction and a mirror. */
  facing: number;
  hp: number;
  deaths: number;
  lastShotTick: number;
  /** One-shot counters. Monotonic, so a `useEffect` dep fires exactly once per event. */
  shots: number;
  hurts: number;
  falls: number;
}

function initialWalk(slot: PlayerSlot): Walk {
  return {
    x: slot.x,
    y: slot.y,
    zone: slot.zone,
    d: 0,
    facing: slot.facing,
    hp: slot.hp,
    deaths: slot.deaths,
    lastShotTick: slot.lastShotTick,
    shots: 0,
    hurts: 0,
    falls: 0,
  };
}

/**
 * Fold one authoritative snapshot into the walk state. **Every trigger is a value diff
 * against the last snapshot consumed**, never a count of notifications — so a byte-
 * identical duplicate advances nothing, with no bookkeeping to get wrong.
 */
function advance(st: Walk, slot: PlayerSlot): void {
  const dx = slot.x - st.x;
  const dy = slot.y - st.y;
  const snapped = slot.zone !== st.zone || Math.abs(dx) + Math.abs(dy) > SNAP;
  st.d = snapped ? 0 : st.d + Math.hypot(dx, dy);
  st.x = slot.x;
  st.y = slot.y;
  st.facing = slot.facing;

  if (slot.hp < st.hp) st.hurts++;
  // `deaths` is the *event*; `hp === 0` is the state. A client that missed a snapshot still
  // sees the counter move.
  // A death is final for the raid: there is no revive edge, hp never leaves zero.
  if (slot.deaths > st.deaths) {
    st.deaths = slot.deaths;
    st.falls++;
  }
  st.hp = slot.hp;

  // Works for remote seats, which "I sent a shoot transaction" cannot — and nineteen other
  // archers firing is most of what a raid looks like.
  if (shotAdvanced(st, slot)) st.shots++;
  st.zone = slot.zone;
  st.lastShotTick = slot.lastShotTick;
}

// At the normal step rate each foot carries weight for three steps and passes for two.
const WALK_POSES = ['walk0', 'walk1', 'walk2', 'walk3'] as const;
const FRAME_DISTANCE = 2.5 * MAP_TILE;
function walkPose(d: number): Pose {
  return WALK_POSES[Math.floor(d / FRAME_DISTANCE) % WALK_POSES.length]!;
}

// ---------------------------------------------------------------------------
// The charge sink
// ---------------------------------------------------------------------------

/**
 * Tell the local archer where its hold stands: `null` released (or walking, or dead), else
 * the tier the stand has reached — 0 drawing, 1 charged ready, 2 super ready.
 *
 * A module-scope sink rather than a ref threaded through `App` -> `World` -> `Arena`, the
 * same shape as `Shot.tsx`'s `fireLocal`: there is exactly one local seat on a page and
 * `App.tsx`'s `onCharge` is the one caller. With no local seat mounted it is a no-op.
 * Nothing on chain says "charging" — only the loose carries the bits — so this is purely
 * the local player's own feedback: the draw pose, the yellow arc filling to tier 1 and the
 * white one on to tier 2, each closing at the instant a release would earn its tier, and
 * the arrowhead pulsing at tier 1 then holding, white-lit, at tier 2.
 */
export function chargeLocal(tier: ShotTier | null): void {
  chargeSink?.(tier);
}

let chargeSink: ((tier: ShotTier | null) => void) | null = null;

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

export interface KnightProps {
  slot: PlayerSlot;
  /** Signed raid ability and sequence, so continuous cooldown writes skip this actor. */
  eventStamp?: number;
  /** The seat this browser drives. Gets the chevron, the ground ring and the charge. */
  mine?: boolean;
  /** No breathe, no recoil, no glow pulse, no translation — fades survive as opacity only. */
  reduced?: boolean;
  /** The boss's next volley is aimed at this seat: the lock closes on it over the wind-up. */
  targeted?: boolean;
}

/**
 * How long a seat must go without an accepted step before it is standing again.
 *
 * The memo comparator skips identical positions, so a stationary seat may receive
 * no further render. Allow three movement intervals for a delayed peer update before planting both feet.
 */
const IDLE_MS = 3 * MOVE_MS;
/** How long the `loose` frame holds after a shot before the arm comes back. */
const LOOSE_MS = 300;
/** One pulse of the ready glow. */
const GLOW_MS = 360;
/** Recoil, in units, by the tier of the loose: plain, charged, super. */
const RECOIL_BY_TIER: readonly [number, number, number] = [2, 4, 6];
/** The white silhouette held over a super-ready archer. Below the hit flash's 0.9 so a hit still reads. */
const SUPER_GLOW_OPACITY = 0.3;
/** One flash of that silhouette when tier 2 lands. */
const SUPER_FLASH_MS = 180;

/** The same foot pivot in every 256px frame keeps the sprite on the on-chain seat. */
const TINTS = ['hue-rotate(185deg) brightness(1.24)', 'hue-rotate(20deg) brightness(1.14)', 'hue-rotate(110deg) brightness(1.2)'];
type RangerPose = Pose | 'dodge' | 'brace' | 'recover';
type Reaction = 'loose' | 'dodge' | 'brace' | 'recover';

const STRIDE_ROW: Record<Dir, number> = { n: 0, ne: 1, e: 2, se: 3, s: 4 };
const STRIDE_COL = { idle: 0, walk0: 1, walk1: 2, walk2: 3, walk3: 4 } as const;

function rangerFrame(dir: Dir, pose: RangerPose): readonly [sheet: string, column: number, row: number, grid: number] {
  switch (pose) {
    case 'idle':
    case 'walk0':
    case 'walk1':
    case 'walk2':
    case 'walk3':
      return [rangerStride, STRIDE_COL[pose], STRIDE_ROW[dir], 5];
  }
  const row = dir === 'n' || dir === 'ne' ? 0 : dir === 'e' ? 1 : 2;
  switch (pose) {
    case 'draw':
    case 'recover': return [rangerActions, 1, row, 3];
    case 'brace':
    case 'dodge': return [rangerActions, 2, row, 3];
    case 'fallen': return [ranger, 0, row, 3];
    default: return [ranger, 2, row, 3];
  }
}

export function RaiderSprite({ dir = 's', pose = 'idle', skin, flash = false, opacity, ref }: {
  dir?: Dir; pose?: RangerPose; skin: SkinId; flash?: boolean; opacity?: number; ref?: Ref<SVGSVGElement>;
}) {
  const [sheet, col, row, grid] = rangerFrame(dir, pose);
  return <svg ref={ref} x={-26} y={-29} width={52} height={52} viewBox={`${col * 256} ${row * 256} 256 256`}
    opacity={opacity} overflow="hidden">
    <image href={sheet} width={grid * 256} height={grid * 256}
      style={{ imageRendering: 'auto', filter: flash ? 'brightness(0) invert(1)' : TINTS[skin] }} />
  </svg>;
}

function KnightBody({ slot, eventStamp = 0, mine = false, reduced = false, targeted = false }: KnightProps) {
  const state = useRef<Walk | null>(null);
  // Guards the fold against React re-rendering this component with the *same* snapshot —
  // StrictMode's double render, or a parent re-rendering for the bullet feed. The decoder
  // allocates a fresh `PlayerSlot` per notification, so object identity is exactly "is
  // this new state".
  const seen = useRef<PlayerSlot | null>(null);
  const w = (state.current ??= initialWalk(slot));
  if (seen.current !== slot) {
    seen.current = slot;
    advance(w, slot);
  }

  const dead = slot.hp === 0;
  const [standing, setStanding] = useState(true);
  const [reaction, setReaction] = useState<Reaction | null>(null);
  const [hold, setHold] = useState<ShotTier | null>(null);
  const bowOut = reaction === 'loose' || reaction === 'recover';
  const aim = bowOut && slot.lastShotTick !== 0 ? decodeAim(slot.classAim) : null;
  const { dir, flip } = dirOf(aim ? dirFromVector(aim[0], aim[1]) : w.facing);
  const skin = skinOf(slot.skinId);
  let pose: RangerPose = standing || reduced ? 'idle' : walkPose(w.d);
  if (hold !== null) pose = hold === 0 ? 'draw' : 'charge1';
  if (reaction !== null) pose = reaction;
  if (dead) pose = 'fallen';
  const flipT = flip ? 'scale(-1,1)' : undefined;

  const bodyRef = useRef<SVGGElement | null>(null);
  const flashRef = useRef<SVGSVGElement | null>(null);
  const glowRef = useRef<SVGSVGElement | null>(null);
  const hitRef = useRef<SVGUseElement | null>(null);
  const arcRef = useRef<SVGCircleElement | null>(null);
  const superArcRef = useRef<SVGCircleElement | null>(null);
  const reactionTimer = useRef(0);
  const actionAnim = useRef<Animation | null>(null);
  const played = useRef({ shots: w.shots, hurts: w.hurts, falls: w.falls, eventStamp });
  const tier: ShotTier = slot.superShot ? 2 : slot.chargedShot ? 1 : 0;

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const p = played.current;
    const event = p.eventStamp === eventStamp ? 'none' : RAID_EVENTS[eventStamp & 3];
    const shot = p.shots !== w.shots;
    const hurt = p.hurts !== w.hurts;
    const fell = p.falls !== w.falls;
    played.current = { shots: w.shots, hurts: w.hurts, falls: w.falls, eventStamp };
    if (!shot && !hurt && !fell && event === 'none') return;

    function moveBody(frames: Keyframe[], duration: number) {
      actionAnim.current?.cancel();
      if (!reduced) actionAnim.current = body!.animate(frames, { duration, easing: 'ease-out' });
    }
    function showPose(next: Reaction, ms: number) {
      clearTimeout(reactionTimer.current);
      setReaction(next);
      reactionTimer.current = window.setTimeout(() => {
        if (next === 'loose') showPose('recover', 100);
        else setReaction(null);
      }, ms);
    }

    if (hurt) {
      play('hurt');
      flashRef.current?.animate([{ opacity: .82 }, { opacity: 0 }], { duration: 140 });
      hitRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 210 });
    }
    if (fell) {
      play('fall');
      const side = (slot.seat & 1) === 0 ? -1 : 1;
      // The resting posture is already prone. Rotate it upright at the first
      // frame, then land on the same floor position a reconnect will render.
      moveBody([
        { transform: `rotate(${74 * side}deg) translateY(-3px)`, opacity: 1 },
        { transform: `rotate(${40 * side}deg) translateY(-5px)`, opacity: .88, offset: .48 },
        { transform: 'rotate(0deg)', opacity: .55 },
      ], 330);
    } else if (!dead && event === 'dodge') {
      showPose('dodge', 300);
      const [x, y] = FACING_UNIT[slot.facing & 7]!;
      moveBody([
        { transform: `translate(${-4*x}px, ${-3*y}px) rotate(${-8*x}deg) scale(1.08,.78)` },
        { transform: `translate(0,-3px) rotate(${24*x}deg) scale(1,.87)`, offset: .46 },
        { transform: 'scale(1.05,.91)', offset: .76 },
        { transform: 'none' },
      ], 300);
    } else if (!dead && (event === 'heartburst' || event === 'perfect')) {
      showPose('brace', 310);
      moveBody([
        { transform: 'scale(1.1,.78)' }, { transform: 'translateY(-3px) scale(.97,1.03)', offset: .4 },
        { transform: 'none' },
      ], 310);
    } else if (!dead && shot) {
      if (!mine) play(tier === 2 ? 'looseSuper' : tier === 1 ? 'looseCharged' : 'loose');
      showPose('loose', LOOSE_MS - 100);
      const [ax, ay] = decodeAim(slot.classAim);
      const kick = RECOIL_BY_TIER[tier];
      moveBody([
        { transform: `translate(${-ax * kick}px,${-ay * kick}px) rotate(${-ax * (5 + tier * 3)}deg)` },
        { transform: `rotate(${ax * 2}deg)`, offset: .72 }, { transform: 'none' },
      ], 165 + tier * 30);
    } else if (!dead && hurt) {
      showPose('brace', 160);
      moveBody([{ transform: 'rotate(-8deg) scale(1.04,.9)' }, { transform: 'none' }], 160);
    }
  }, [w, w.shots, w.hurts, w.falls, eventStamp, dead, reduced, slot.seat, slot.facing, slot.classAim, tier, mine]);

  useEffect(() => () => {
    clearTimeout(reactionTimer.current);
    actionAnim.current?.cancel();
  }, []);

  // Refresh the idle timeout only on displacement. Damage/aim updates leave a
  // running archer in stride even if that packet carries the previous position.
  useEffect(() => {
    if (dead || !w.d) { setStanding(true); return; }
    setStanding(false);
    const idle = window.setTimeout(() => setStanding(true), IDLE_MS);
    return () => clearTimeout(idle);
  }, [dead, w.d]);

  // The charge sink. Only the local seat listens. Each tier's cue is played here, on the
  // edge `controls.ts` reports at the instant a release would earn it — the same instant
  // the matching arc closes — and nowhere else. This used to run its own `CHARGE_MS` timer
  // and chime 250 ms before the send margin; harmless under auto-fire, a plain arrow after
  // a full stand under release-to-fire.
  useEffect(() => {
    if (!mine) return;
    const me = (tier: ShotTier | null): void => {
      setHold(tier);
      if (tier === 1) play('chargeReady');
      if (tier === 2) {
        play('superReady');
        // The flash: the white silhouette, once, over the glow that then stays.
        flashRef.current?.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: SUPER_FLASH_MS });
      }
    };
    chargeSink = me;
    return () => {
      if (chargeSink === me) chargeSink = null;
    };
  }, [mine]);

  const charging = hold !== null && !dead;
  const drawn = hold !== null && hold > 0 && !dead;

  // The yellow arc fills once per hold and holds full: `fill: 'forwards'` is the resting
  // value while the node lives, and the node lives exactly as long as the hold. Not gated
  // on reduced motion — it is the progress readout, not decoration. Its duration is the
  // stand a release needs, margin included, so full means "let go now".
  useEffect(() => {
    if (!charging) return;
    arcRef.current?.animate([{ strokeDashoffset: `${ARC_C}px` }, { strokeDashoffset: '0px' }], {
      duration: holdMsFor(1),
      easing: 'linear',
      fill: 'forwards',
    });
  }, [charging]);

  // The white arc, outside the yellow one, starts the moment tier 1 lands and fills over
  // the rest of the super stand — so a full yellow ring reads "charged" and a full white
  // ring reads "the beam", at a glance, from across the pit.
  useEffect(() => {
    if (!drawn) return;
    superArcRef.current?.animate([{ strokeDashoffset: `${SUPER_ARC_C}px` }, { strokeDashoffset: '0px' }], {
      duration: holdMsFor(2) - holdMsFor(1),
      easing: 'linear',
      fill: 'forwards',
    });
  }, [drawn]);

  // The ready glow: `charge1` over `charge0`, one opacity loop, so the arrowhead pulses
  // between the two baked glow sizes. At tier 2 the loop ends and the glow HOLDS under the
  // white silhouette: the beam is armed, and nothing about the picture should be moving.
  const pulsing = hold === 1 && !dead && !reduced;
  useEffect(() => {
    if (!pulsing) return;
    const anim = glowRef.current?.animate([{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }], {
      duration: GLOW_MS,
      iterations: Infinity,
    });
    return () => anim?.cancel();
  }, [pulsing]);

  // Your own bar is always on in the pit ("show our hp when inside boss"): the top-centre
  // bar is where the number lives, but in a fight the eyes are on the archer, and the bar
  // over its head is the one that is read. Every other seat's bar still appears only once
  // it is hurt — twenty always-on bars is twenty pieces of chrome over the boss art.
  const damaged = slot.hpMax > 0 && slot.hp < slot.hpMax && !dead;
  const barShown = damaged || (mine && !dead && slot.hpMax > 0 && slot.zone === ZONE_ARENA);
  const hp = barShown ? Math.max(0, Math.min(1, slot.hp / slot.hpMax)) : 0;

  return (
    <>
      <ellipse cy={FEET_Y} rx={11} ry={4} fill={PAL.outline} opacity={0.45} />
      {!mine && !dead && <g aria-hidden="true">
        <ellipse cy={FEET_Y} rx={14} ry={5} fill="none" stroke={KEYLINE} strokeWidth={3.4}/>
        <ellipse cy={FEET_Y} rx={14} ry={5} fill="none" stroke={KNIGHT_SKINS[skin]} strokeWidth={1.8}/>
      </g>}

      {/* Cue 2 of 3 for finding yourself. Two tones, wide dark under narrow bright, because
          one of the two has to be winning on every ground the ring can land on: `#eafff4`
          is 7.94:1 against the darkest sampled floor and `#05060a` is 10.96:1 against a lit
          ally rim or a brazier patch. */}
      {mine && (
        <>
          <ellipse cy={FEET_Y} rx={18} ry={7} fill="none" stroke={KEYLINE} strokeWidth={5} opacity={0.75} />
          <ellipse
            cy={FEET_Y}
            rx={18}
            ry={7}
            fill="none"
            stroke={PAL.selfRing}
            strokeWidth={3}
            opacity={0.9}
          />
        </>
      )}

      {charging && (
        <circle
          ref={arcRef}
          cy={FEET_Y}
          r={ARC_R}
          fill="none"
          stroke={PAL.ventOpen}
          strokeWidth={2}
          strokeDasharray={ARC_C}
          strokeDashoffset={ARC_C}
          transform={`rotate(-90 0 ${FEET_Y})`}
          opacity={0.85}
        />
      )}
      {drawn && (
        <circle
          ref={superArcRef}
          cy={FEET_Y}
          r={SUPER_ARC_R}
          fill="none"
          stroke={PAL.selfRing}
          strokeWidth={2}
          strokeDasharray={SUPER_ARC_C}
          strokeDashoffset={SUPER_ARC_C}
          transform={`rotate(-90 0 ${FEET_Y})`}
          opacity={0.9}
        />
      )}

      <g ref={bodyRef} className="ranger-reaction" opacity={dead ? 0.55 : 1}>
        {/* One flip for the whole stack: every sprite in it shares the facing. */}
        <g transform={dead ? undefined : flipT}>
          <g className="ranger-posture" data-pose={pose} data-facing={dir} data-motion={reduced ? 'reduced' : 'full'}
            style={dead ? {transform: `rotate(${slot.seat & 1 ? -74 : 74}deg)`} : undefined}>
          <RaiderSprite dir={dir} pose={pose} skin={skin} />
          {drawn && <RaiderSprite ref={glowRef} dir={dir} pose="charge1" skin={skin} flash opacity={hold === 2 ? SUPER_GLOW_OPACITY : 0}/>}
          <RaiderSprite ref={flashRef} dir={dir} pose={pose} skin={skin} flash opacity={0} />
          </g>
        </g>
        {/* The ordnance splat, `tools/gen_ordnance.py`'s 18 px `#ord-hit`, centred on the
            hit circle. A symbol with a viewBox needs its size on the `<use>`. */}
        <use ref={hitRef} href="#ord-hit" x={-9} y={-9} width={18} height={18} opacity={0} />
      </g>

      {/* The boss is aiming here. `tools/gen_ordnance.py`'s three-frame lock, closing on
          the body over the wind-up's 1.5 s (`.hr-lock-frames`, `styles.css`) and holding
          its last frame — the same information the old dashed aim lines carried, as a pixel
          cue on the raider it is about. After the body, so it is drawn OVER it: the body
          would hide every frame but the widest. Mounted only while `targeted`, so it starts
          at the wind-up's first frame. `--strip` is the last frame's offset: `jump-none`
          spreads the three frames over the run, and the strip never steps past the end. */}
      {targeted && (
        <svg x={-ORD_LOCK.w / 2} y={-ORD_LOCK.h / 2} width={ORD_LOCK.w} height={ORD_LOCK.h} aria-hidden="true">
          <use
            className="hr-lock-frames"
            href="#ord-lock"
            width={ORD_LOCK.w * ORD_LOCK.frames}
            height={ORD_LOCK.h}
            style={{ '--strip': `${-ORD_LOCK.w * (ORD_LOCK.frames - 1)}px` } as CSSProperties}
          />
        </svg>
      )}

      {/* Cue 1 of 3, and the only one that works when you are completely hidden behind another
          archer — so it is never clipped, never faded, and never suppressed while dead: a
          player watching the rest of the raid from the floor still needs to know which
          corpse is theirs. The keyline exists because the chevron's one bad background is an ally's
          lifted rim; `paint-order: stroke` puts it outside the fill so the shape does not
          shrink to pay for it. It cannot be occluded: draw order is ascending `y`, so only an
          ally with a larger `y` paints later, and such an ally's head top sits at worst 29
          units below this chevron (legibility.md §5.4). */}
      {mine && (
        <path
          d="M-7,-43 L7,-43 L0,-34 Z"
          fill={PAL.selfRing}
          stroke={KEYLINE}
          strokeWidth={2}
          paintOrder="stroke"
        />
      )}

      {/* Twenty always-on bars is twenty pieces of chrome over the area the boss art
          occupies. One comparison removes most of them for most of the fight. */}
      {barShown && (
        <>
          <rect x={-HP_BAR_W / 2} y={-33} width={HP_BAR_W} height={4} fill={PAL.hpBack} opacity={0.6} />
          <rect x={-HP_BAR_W / 2} y={-33} width={HP_BAR_W * hp} height={4} fill={PAL.hpFill} />
        </>
      )}
    </>
  );
}

/**
 * Does this seat draw the same picture it drew last time.
 *
 * **The comparison is over VALUES, never over object identity.** Every accepted `move` is
 * one `Players` write, the chain accepts ~322 of them a second at twenty seats, and the
 * decoder allocates a fresh {@link PlayerSlot} for ALL twenty seats on each one — so a
 * shallow prop compare memoises exactly nothing, and an unmemoised `Knight` re-rendered
 * the whole twenty-seat actor layer ~322 times a second for one seat's step. That is the
 * measured root of the frame-budget failure (`docs/perf/frame-budget-17.md` §7 item 2:
 * "the rate has to come down at the REACT boundary, not the socket"). One write now
 * re-renders the one seat it moved.
 *
 * The fields are exactly what this component reads, and it is a closed list on purpose —
 * a field added to the render and forgotten here is a seat that stops updating, which
 * is silent. In render order: position and facing (the walk, via `advance`), `hp`/`hpMax`
 * (the flash, the corpse, the bar), `deaths` (the fall), `lastShotTick`, `chargedShot`
 * and `superShot` (the recoil and the loose),
 * skin and zone (the sprite and health bar), and the signed ability event stamp.
 * The shot tick changes with its aim, so a release already receives the matching aim byte.
 *
 * `advance` reads exactly this subset too, so a skipped snapshot is one that would have
 * folded nothing: the fold stays driven by `seen.current !== slot` and stays correct
 * against whichever snapshot was last *rendered*.
 *
 * Nothing here reads `arena.tick` — the respawn arc that did is gone with the respawn —
 * so an `Arena` write (half the feed) re-renders no seat at all.
 */
function sameSeat(a: KnightProps, b: KnightProps): boolean {
  const p = a.slot;
  const n = b.slot;
  return (
    a.mine === b.mine &&
    a.reduced === b.reduced &&
    a.targeted === b.targeted &&
    a.eventStamp === b.eventStamp &&
    p.x === n.x &&
    p.y === n.y &&
    p.facing === n.facing &&
    p.zone === n.zone &&
    p.hp === n.hp &&
    p.hpMax === n.hpMax &&
    p.deaths === n.deaths &&
    p.lastShotTick === n.lastShotTick &&
    p.chargedShot === n.chargedShot &&
    p.superShot === n.superShot &&
    p.skinId === n.skinId
  );
}

/**
 * One seat, re-rendered only when its own bytes say something changed. See {@link sameSeat}.
 *
 * This also holds the LOCAL seat to the input rate rather than the render rate: `Arena`
 * hands it a `predictedSlot` whose identity discipline exists for the same reason this
 * comparison does, and the two now agree instead of one covering for the other.
 */
export const Knight = memo(KnightBody, sameSeat);

// ---------------------------------------------------------------------------
// Self-check
//
// `advance` is the whole animation contract and every one of its failure modes is silent:
// a walk driven by anything but displacement moonwalks, a missing snap guard spins the
// legs across a teleport, a facing table that mirrors the wrong side draws half the raid
// aiming away from the boss, and an event that fires on a duplicate notification fires
// twice a second forever. Dev-only.
// ---------------------------------------------------------------------------

if (import.meta.env.DEV) {
  const ok = (cond: boolean, what: string): void => {
    if (!cond) throw new Error(`Knight self-check: ${what}`);
  };

  const slot = (o: Partial<PlayerSlot>): PlayerSlot =>
    ({
      seat: 0,
      occupied: true,
      zone: 0,
      facing: 0,
      chargedShot: false,
      superShot: false,
      classAim: 0,
      skinId: 0,
      x: 100,
      y: 100,
      hp: 100,
      hpMax: 100,
      lastMoveSeq: 0,
      deaths: 0,
      respawnAtTick: 0,
      lastShotTick: 0,
      lastMoveTick: 0,
      damageDealt: 0,
      sessionPubkey: new Uint8Array(32),
      identity: new Uint8Array(32),
      ...o,
    }) as PlayerSlot;

  const st = initialWalk(slot({}));

  // A duplicate delivery is byte-identical, so it diffs to nothing. This is the whole
  // duplicate-proofing: no counter, no latch, no bookkeeping.
  advance(st, slot({}));
  advance(st, slot({}));
  ok(st.d === 0 && st.shots === 0 && st.hurts === 0, 'a duplicate snapshot advances nothing');

  // One full left/right stride spans ten accepted tile steps.
  advance(st, slot({ x: 100 + MAP_TILE }));
  ok(st.d === MAP_TILE, 'one accepted move is one tile of stride');
  ok(walkPose(MAP_TILE) === 'walk0' && walkPose(5 * MAP_TILE) === 'walk2', 'opposite foot contacts');
  ok(walkPose(3 * MAP_TILE) === 'walk1' && walkPose(8 * MAP_TILE) === 'walk3', 'both passing phases');
  ok(walkPose(10 * MAP_TILE) === 'walk0', 'one complete stride');

  advance(st, slot({ x: 100 + MAP_TILE }));
  ok(st.d === MAP_TILE, 'an unchanged position adds no stride');
  advance(st, slot({ x: 100 + MAP_TILE + 11, y: 111 }));
  ok(Math.abs(st.d - MAP_TILE - Math.hypot(11, 11)) < .001, 'diagonal strides follow ground distance');

  // A reconcile across a stall is a teleport of hundreds of units. Accumulating it would
  // spin the legs.
  advance(st, slot({ x: 900, y: 900 }));
  ok(st.d === 0, 'a teleport resets the stride instead of adding to it');

  // Facing is stored verbatim and every client draws the same seat the same way; the
  // western half of the compass is the eastern half mirrored, and N and S never mirror.
  advance(st, slot({ x: 900, y: 900, facing: 6 }));
  ok(st.facing === 6, 'facing is the byte');
  ok(dirOf(0).dir === 'n' && !dirOf(0).flip && dirOf(4).dir === 's' && !dirOf(4).flip, 'the poles');
  ok(dirOf(2).dir === 'e' && !dirOf(2).flip && dirOf(6).dir === 'e' && dirOf(6).flip, 'west is east mirrored');
  ok(dirOf(1).dir === 'ne' && dirOf(7).dir === 'ne' && dirOf(7).flip, 'north-west is north-east mirrored');
  ok(dirOf(3).dir === 'se' && dirOf(5).dir === 'se' && dirOf(5).flip, 'south-west is south-east mirrored');
  ok(dirOf(200).dir === 'n', 'a byte the table does not hold degrades to north');

  // hp decreasing is the hit; `deaths` incrementing is the death. Both are diffs, neither
  // is a flag on chain, and a byte-identical corpse falls once.
  advance(st, slot({ x: 900, y: 900, facing: 2, hp: 60 }));
  ok(st.hurts === 1, 'a hp decrease is one flash');
  advance(st, slot({ x: 900, y: 900, facing: 2, hp: 0, deaths: 1 }));
  advance(st, slot({ x: 900, y: 900, facing: 2, hp: 0, deaths: 1 }));
  ok(st.falls === 1, 'the death event is the deaths counter, once');

  advance(st, slot({ x: 900, y: 900, facing: 2, lastShotTick: 12 }));
  advance(st, slot({ x: 900, y: 900, facing: 2, lastShotTick: 12 }));
  ok(st.shots === 1, 'a repeated last_shot_tick recoils once');
  advance(st, slot({ lastShotTick: 200000 }));
  advance(st, slot({ zone: ZONE_ARENA, lastShotTick: 0 }));
  advance(st, slot({ zone: ZONE_ARENA, lastShotTick: 105 }));
  ok(st.shots === 3, 'a gate resets the practice clock before the first raid release');
  const practiced = initialWalk(slot({ lastShotTick: 200000 }));
  advance(practiced, slot({ zone: ZONE_ARENA, lastShotTick: 105 }));
  ok(practiced.shots === 1, 'a coalesced gate and arena shot still releases');

  // An out-of-range `skin_id` is reachable: the program stores the byte verbatim and only
  // the Worker range-checks it. It must degrade to skin 0, not throw inside twenty seats.
  ok(skinOf(200) === 0 && skinOf(-1) === 0 && skinOf(2) === 2, 'an out-of-range skin clamps');



  // Ascending y, ties on seat — anything else swaps two level archers every notification.
  const order = knightDrawOrder([
    slot({ seat: 3, y: 50 }),
    slot({ seat: 1, y: 10 }),
    slot({ seat: 2, y: 10 }),
    slot({ seat: 4, y: 0, occupied: false }),
  ]);
  ok(order.map((s) => s.seat).join(',') === '1,2,3', 'draw order is y then seat, occupied only');

  // The memo comparison. Every failure mode here is silent in exactly one of two
  // directions: a field left out is a seat that stops updating, a field wrongly included
  // is the twenty-seat re-render this exists to remove, coming straight back.
  const props = (o: Partial<PlayerSlot>): KnightProps => ({ slot: slot(o) });
  const base = props({});
  ok(sameSeat(base, props({})), 'a byte-identical seat is skipped');
  ok(!sameSeat(base, props({ x: 100 + MAP_TILE })), 'a step renders');
  ok(!sameSeat(base, props({ facing: 6 })), 'a turn renders');
  ok(!sameSeat(base, { ...base, eventStamp: 5 }), 'a confirmed dodge interrupts the gait');
  for (const { dir } of DIR_OF) {
    const cells = ['idle', ...WALK_POSES].map(pose => rangerFrame(dir, pose as RangerPose).slice(1, 3).join(','));
    ok(new Set(cells).size === 5, `${dir} has a standing pose and four distinct stride frames`);
  }
  ok(!sameSeat(base, props({ zone: 1 })), 'entering the arena updates the health bar');
  ok(!sameSeat(base, props({ hp: 60 })), 'a hit renders');
  ok(!sameSeat(base, props({ hp: 0, deaths: 1 })), 'a death renders');
  ok(!sameSeat(base, props({ lastShotTick: 12 })), 'a shot renders');
  ok(!sameSeat(base, props({ chargedShot: true })), 'a charged loose renders');
  ok(!sameSeat(base, props({ superShot: true })), 'a super loose renders');
  ok(!sameSeat(base, props({ skinId: 2 })), 'a re-skin renders');
  ok(!sameSeat(base, { ...base, mine: true }), 'the local cues render');
  // The rows the whole fix rests on: the aim bits move with every `Arena` write and
  // nothing here draws them, and a corpse is a corpse — `respawnAtTick` is unread.
  ok(sameSeat(base, props({ classAim: 0x3f })), 'aim alone is skipped');
  ok(
    sameSeat(props({ hp: 0, deaths: 1 }), props({ hp: 0, deaths: 1, respawnAtTick: 30 })),
    'a dead seat with nothing else changed is skipped',
  );
}
