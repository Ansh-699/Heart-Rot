/**
 * The waiting hall mounts once under the camera. Keep this element static across network
 * updates. Passage owns the lift on the three .gate-portcullis nodes.
 */
import type { ReactElement } from 'react';

import { LOBBY_TOP, MAP_TILE, MAP_TILES, TIER_NAMES, isWallTile } from '@heartrot/client';

import { roomGlow, roomMotes } from './RoomLight';
import {
  GATE_IMGS,
  LOBBY_FLOOR,
  LOBBY_GATES,
  LOBBY_IMG,
  LOBBY_LIGHTS,
  VOID,
  type ImgRect,
} from './rooms.gen';
import { ARENA_UNITS } from './sprites';
import { VIEW_LOBBY } from './viewport';

import ossuary from './rooms/portal-1.webp';
import chapel from './rooms/portal-2.webp';
import vault from './rooms/portal-3.webp';

const portals = [ossuary, chapel, vault];

/** A painting placed at its generated world rect. */
const painting = (img: ImgRect): ReactElement => (
  <image
    href={img.src}
    x={img.x}
    y={img.y}
    width={img.w}
    height={img.h}
    // The rect IS the fit `gen_rooms.py` computed from the source's own aspect; `none`
    // makes the browser honour it to the unit rather than re-fit inside it.
    preserveAspectRatio="none"
    style={{ imageRendering: 'auto' }}
  />
);

/**
 * Mount as `{WAITING}`, in room B's place, as the first child of `#camera`.
 * Do not wrap it, do not give it a changing key, do not pass it anything.
 */
export const WAITING: ReactElement = (
  <g
    id="waiting-room"
    aria-hidden
    // Promotion hint. No transform is ever written here — `#camera` above owns the one
    // the passage animates, and two writers on one node's transform is this project's
    // signature bug.
    style={{ willChange: 'transform', pointerEvents: 'none' }}
  >
    {/* The void, so the frame can never show raw page behind the room. `vp-void` is
        load-bearing and `useViewport` refuses to mount a room without it (viewport.ts):
        it resizes every node carrying the class to the LIVE viewBox inflated by
        `VIEW_BLEED` on each resize. The attributes below are only the pre-layout frame. */}
    <rect
      className="vp-void"
      x={-ARENA_UNITS}
      y={-ARENA_UNITS}
      width={3 * ARENA_UNITS}
      height={3 * ARENA_UNITS}
      fill={VOID.lobby}
    />
    {painting(LOBBY_IMG)}
    {roomGlow('lobby-glow', LOBBY_LIGHTS, true)}
    {roomMotes(VIEW_LOBBY, LOBBY_LIGHTS)}
    <defs>
      <linearGradient id="gate-sill" x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop offset=".72" stopColor="#100e15" stopOpacity="0" />
        <stop offset="1" stopColor="#100e15" stopOpacity=".75" />
      </linearGradient>
    </defs>
    {GATE_IMGS.map((img, tier) => (
      <g key={tier}>
        {/* The stone lintel in the repaint sits ten units above the reference gate crop. */}
        <svg x={img.x} y={img.y - 10} width={img.w} height={img.h} viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <clipPath id={`raid-arch-${tier}`}>
              <path d="M3 100V53a47 50 0 0 1 94 0v47Z" />
            </clipPath>
          </defs>
          <g clipPath={`url(#raid-arch-${tier})`}>
            <image href={portals[tier]} width="100" height="100" preserveAspectRatio="xMidYMin slice" opacity=".9" />
            {/* Crop to the ironwork. The painted arch stays in place as the bars lift. */}
            <g className="gate-portcullis" data-tier={tier} style={{ mixBlendMode: 'screen' }}>
              <image href={img.src} x="-13" y="-19" width="126" height="146" preserveAspectRatio="none" />
            </g>
            <rect width="100" height="100" fill="url(#gate-sill)" />
          </g>
        </svg>
        <text className="gate-name" x={img.x + img.w / 2} y={img.y - 32}
          textAnchor="middle" dominantBaseline="central">{TIER_NAMES[tier]}</text>
      </g>
    ))}
  </g>
);

// ---------------------------------------------------------------------------
// Boot check
//
// Every failure below is silent on screen: a painting a tile off its grid reads as
// permanent lag (this project's signature misdiagnosis), a portcullis that does not
// cover its doorway lifts to reveal a strip of painted bars, and a mark over the wrong
// block sends the raid to the wrong tier. Dev-only, run by
// `scripts/spike/scenemount/devcheck.mjs`; the generator's `--check` guards the other side.
// ---------------------------------------------------------------------------

if (import.meta.env.DEV) {
  const ok = (cond: boolean, what: string): void => {
    if (!cond) throw new Error(`WaitingRoom boot check: ${what}`);
  };

  // The painting is fitted to the room's height, so its top and bottom edges are the
  // frame's — `gen_rooms.py` reads `LOBBY_HEAD`/`LOBBY_FOOT` out of viewport.ts to make
  // that true, and this is where a drift between the two files is caught.
  ok(
    Math.abs(LOBBY_IMG.y - VIEW_LOBBY.y) <= 1 && Math.abs(LOBBY_IMG.h - VIEW_LOBBY.h) <= 1,
    `LOBBY_IMG spans y ${LOBBY_IMG.y}..${LOBBY_IMG.y + LOBBY_IMG.h} but VIEW_LOBBY spans ` +
      `${VIEW_LOBBY.y}..${VIEW_LOBBY.y + VIEW_LOBBY.h}`,
  );

  // Walkable == painted, both directions, over every lobby tile: a tile is walkable exactly
  // when it lies wholly inside the painted floor. The floor is a union of rects and a tile
  // may straddle two of them, so "wholly inside" is sampled, not tested against one rect.
  // A wall inside the paint is a floor the chain refuses to walk; a walkable tile outside
  // it is a knight standing on masonry.
  const onFloor = (x: number, y: number): boolean =>
    LOBBY_FLOOR.some((f) => x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h);
  const SAMPLES = 4;
  for (let ty = LOBBY_TOP / MAP_TILE; ty < MAP_TILES; ty++) {
    for (let tx = 0; tx < MAP_TILES; tx++) {
      let painted = true;
      for (let j = 0; j < SAMPLES && painted; j++) {
        for (let i = 0; i < SAMPLES; i++) {
          const x = tx * MAP_TILE + (i * MAP_TILE) / (SAMPLES - 1);
          const y = ty * MAP_TILE + (j * MAP_TILE) / (SAMPLES - 1);
          if (!onFloor(x, y)) {
            painted = false;
            break;
          }
        }
      }
      ok(
        painted === !isWallTile(tx, ty),
        `tile (${tx}, ${ty}) is ${painted ? 'painted floor but a wall' : 'walkable but off the painted floor'} ` +
          '— re-run tools/gen_rooms.py then tools/gen_map.py',
      );
    }
  }

  // The gates: tiers 0.. left to right, one portcullis and one label each, and each block
  // IS a block of walkable tiles with wall either side of it — the same `G` runs
  // `gen_map.py` numbers, re-read here from the wall table the chain ships.
  ok(LOBBY_GATES.length === GATE_IMGS.length, `${LOBBY_GATES.length} gates but ${GATE_IMGS.length} portcullises`);
  ok(LOBBY_GATES.length === TIER_NAMES.length, `${LOBBY_GATES.length} gates but ${TIER_NAMES.length} labels`);
  LOBBY_GATES.forEach((g, i) => {
    ok(g.tier === i, `gate ${i} carries tier ${g.tier}`);
    const before = LOBBY_GATES[i - 1];
    ok(before === undefined || before.x + before.w < g.x, `gate ${i} is not right of gate ${i - 1}`);
    const tx0 = g.x / MAP_TILE;
    const tx1 = (g.x + g.w) / MAP_TILE - 1;
    for (let ty = g.y / MAP_TILE; ty < (g.y + g.h) / MAP_TILE; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) ok(!isWallTile(tx, ty), `gate ${i} tile (${tx}, ${ty}) is wall`);
      ok(isWallTile(tx0 - 1, ty) && isWallTile(tx1 + 1, ty), `gate ${i} is not walled off on row ${ty}`);
    }
    // The portcullis spans the block's rows and reaches its outer tiles' centres, so its
    // lift clears the whole seam the seat stands in.
    const img = GATE_IMGS[i];
    ok(
      img !== undefined &&
        img.y <= g.y &&
        img.y + img.h >= g.y + g.h &&
        img.x <= g.x + MAP_TILE / 2 &&
        img.x + img.w >= g.x + g.w - MAP_TILE / 2,
      `portcullis ${i} does not cover gate block ${g.x}..${g.x + g.w} x ${g.y}..${g.y + g.h}`,
    );
  });

  // Every light is on the painting: a glow in the void is a torch nobody drew.
  for (const l of LOBBY_LIGHTS) {
    ok(
      l.x >= LOBBY_IMG.x && l.x <= LOBBY_IMG.x + LOBBY_IMG.w && l.y >= LOBBY_IMG.y && l.y <= LOBBY_IMG.y + LOBBY_IMG.h,
      `light at (${l.x}, ${l.y}) is off the painting`,
    );
  }
}
