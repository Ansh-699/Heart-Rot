/**
 * The fight room uses the high-resolution repaint in ARENA_IMG. The generated
 * world rectangle fits the original dais, stair, brazier and boss measurements.
 * The pit floor stays visible behind the separately animated boss and each torn limb.
 *
 * BOSS_ARENA is a single static element. The camera owns its transform and the
 * sibling gallery extends the north wall above its cornice.
 */
import type { ReactElement } from 'react';

import {
  BOSS_ANCHOR_X,
  BOSS_ANCHOR_Y,
  BOSS_SPAWN,
  MAP_TILE,
  MAP_TILES,
  PIT_BOT,
  PIT_TOP,
  isDaisTile,
} from '@heartrot/client';

import { roomGlow, roomMotes } from './RoomLight';
import { ARENA_IMG, ARENA_LIGHTS, ARENA_PLATFORM, BOSS_CROP, VOID } from './rooms.gen';
import { ARENA_UNITS } from './sprites';
import { VIEW_ARENA } from './viewport';

/** The tier's gallery sits behind the stone cornice at the top of the arena.
 * Its three views show the ossuary shelves, stained glass and iron throne. */
export const RAID_BACKDROPS = [1, 2, 3].map(floor => (
  <svg
    key={floor}
    aria-hidden="true"
    pointerEvents="none"
    x={ARENA_IMG.x}
    y={VIEW_ARENA.y - 4}
    width={ARENA_IMG.w}
    height={ARENA_IMG.y - VIEW_ARENA.y + 4}
    viewBox="0 118 1672 76"
    overflow="hidden"
    preserveAspectRatio="none"
  >
    <defs>
      <linearGradient id="gallery-shadow" x2="0" y2="1">
        <stop stopColor="#0b121c" stopOpacity=".44"/>
        <stop offset=".52" stopColor="#0a1019" stopOpacity=".55"/>
        <stop offset="1" stopColor="#080d14" stopOpacity=".96"/>
      </linearGradient>
    </defs>
    <image href={`/dungeon/floor-${floor}.webp`} width="1672" height="941" style={{ imageRendering: 'auto' }}/>
    <rect x="0" y="118" width="1672" height="76" fill="url(#gallery-shadow)"/>
  </svg>
));

export const BOSS_ARENA: ReactElement = (
  <g
    id="boss-arena"
    aria-hidden
    // The promotion hint. No transform is ever written to this node — `#camera` above it
    // owns the passage's translate, and two writers on one node's transform is this
    // project's signature bug.
    style={{ willChange: 'transform', pointerEvents: 'none' }}
  >
    {/* Void under everything, so the fitted viewBox's bleed never shows the host's own
        background. `vp-void` is load-bearing and `useViewport` refuses to mount a room
        without it: it RESIZES every node with that class to the live box inflated by
        `VIEW_BLEED` on each resize. The attributes below are only the pre-layout frame. */}
    <rect
      className="vp-void"
      x={-ARENA_UNITS}
      y={-ARENA_UNITS}
      width={3 * ARENA_UNITS}
      height={3 * ARENA_UNITS}
      fill={VOID.arena}
    />
    <image
      href={ARENA_IMG.src}
      x={ARENA_IMG.x}
      y={ARENA_IMG.y}
      width={ARENA_IMG.w}
      height={ARENA_IMG.h}
      // The high-resolution plate shares the original reference’s world rectangle.
      preserveAspectRatio="none"
      style={{ imageRendering: 'auto' }}
    />
    {roomGlow('arena-glow', ARENA_LIGHTS, true)}
    {roomMotes(VIEW_ARENA, ARENA_LIGHTS)}
  </g>
);

// ---------------------------------------------------------------------------
// Boot check
//
// Every failure here is silent and shows as something else: a painting a row off the rim
// is a raider standing on the void, a pit tile off the dais is permanent lag, and a rig a
// unit off its cut is a sliver of painted-out floor showing around every limb. Dev-only,
// run by `scripts/spike/scenemount/devcheck.mjs`; the generators' `--check` guard the
// other side.
// ---------------------------------------------------------------------------

if (import.meta.env.DEV) {
  const ok = (cond: boolean, what: string): void => {
    if (!cond) throw new Error(`BossArena boot check: ${what}`);
  };

  // The painting rests on the rim and spans the frame: the stairs run off the bottom edge
  // exactly where the paint ends, and no stage aspect can show void beside it.
  ok(ARENA_IMG.y + ARENA_IMG.h === PIT_BOT + 1, `ARENA_IMG ends at ${ARENA_IMG.y + ARENA_IMG.h}, the rim is ${PIT_BOT + 1}`);
  ok(
    ARENA_IMG.x <= VIEW_ARENA.x && ARENA_IMG.x + ARENA_IMG.w >= VIEW_ARENA.x + VIEW_ARENA.w,
    `ARENA_IMG spans x ${ARENA_IMG.x}..${ARENA_IMG.x + ARENA_IMG.w}, narrower than the frame`,
  );

  // Dais == painted over the pit rows, both directions, against the platform ellipse the
  // grid was cut from. The generator's rule is a coverage threshold, so the consumer's
  // check is the pair of bounds that hold for ANY threshold: a dais tile touches the
  // platform, and a tile wholly inside the platform is dais. `isDaisTile`, not
  // `!isWallTile`: since the pit became the whole ellipse the rows above the boss's feet
  // hold air over the shoulders -- open to rays, closed to feet -- and that air is off the
  // paint by construction (140 tiles failed the wall-based reading of this check).
  const { cx, cy, rx, ry } = ARENA_PLATFORM;
  const norm = (x: number, y: number): number => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
  const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
  for (let ty = PIT_TOP / MAP_TILE; ty <= PIT_BOT / MAP_TILE; ty++) {
    for (let tx = 0; tx < MAP_TILES; tx++) {
      const x0 = tx * MAP_TILE;
      const y0 = ty * MAP_TILE;
      const x1 = x0 + MAP_TILE;
      const y1 = y0 + MAP_TILE;
      // The tile's nearest point to the centre in the ellipse's own metric is the per-axis
      // clamp, so the tile meets the ellipse exactly when that point is inside it.
      const touches = norm(clamp(cx, x0, x1), clamp(cy, y0, y1)) <= 1;
      const within = norm(x0, y0) <= 1 && norm(x1, y0) <= 1 && norm(x0, y1) <= 1 && norm(x1, y1) <= 1;
      const dais = isDaisTile(tx, ty);
      ok(!dais || touches, `pit tile (${tx}, ${ty}) is dais but off the painted platform`);
      ok(!within || dais, `pit tile (${tx}, ${ty}) is painted platform but not dais`);
    }
  }

  // THE ONE THAT MATTERS. `Boss.tsx` draws the atlas at `BOSS_SPAWN + BOSS_ANCHOR`;
  // `gen_boss.py` cut the atlas out of the painting at `BOSS_CROP`, and `gen_rooms.py`
  // painted the demon out inside that same cut. Equal, or the rig sits beside its own
  // hole and every limb wears a rim of cloned floor.
  const rigX = BOSS_SPAWN[0] + BOSS_ANCHOR_X;
  const rigY = BOSS_SPAWN[1] + BOSS_ANCHOR_Y;
  ok(
    rigX === BOSS_CROP.x && rigY === BOSS_CROP.y,
    `the rig lands at (${rigX}, ${rigY}) but the crop was cut at (${BOSS_CROP.x}, ${BOSS_CROP.y}) — ` +
      'arena.json boss_crop_px and hitboxes.json crop_px disagree; re-run tools/gen_rooms.py, gen_boss.py, gen_hitboxes.py',
  );
  // And the crop was cut from inside the painting (its bottom may hang below the rim as
  // transparent padding, so only the top and sides are bounded).
  ok(
    BOSS_CROP.x >= ARENA_IMG.x && BOSS_CROP.x + BOSS_CROP.w <= ARENA_IMG.x + ARENA_IMG.w && BOSS_CROP.y >= ARENA_IMG.y,
    'BOSS_CROP reaches outside the painting it was cut from',
  );
  // Every light is on the painting: a glow in the void is a brazier nobody drew.
  for (const l of ARENA_LIGHTS) {
    ok(
      l.x >= ARENA_IMG.x && l.x <= ARENA_IMG.x + ARENA_IMG.w && l.y >= ARENA_IMG.y && l.y <= ARENA_IMG.y + ARENA_IMG.h,
      `light at (${l.x}, ${l.y}) is off the painting`,
    );
  }
}
