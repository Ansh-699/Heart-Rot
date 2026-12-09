// @generated from assets/map/arena.json `doors`, assets/rooms/lobby.png and assets/sprites/*-mark.png
// by `python3 tools/gen_side_rooms.py` -- DO NOT EDIT.
//
// The side rooms off the lobby, each painted onto the chain's own tiles. Every number here is
// in WORLD UNITS: a painting's floor is exactly its `SIDE_ROOMS[i].floor` (map.ts), so a seat
// the chain puts in a room's zone is drawn on its floor with no offset anywhere. Edit the
// tool or arena.json's `doors` block, then re-run the command above.
import secretPng from './rooms/secret.png?no-inline';
import keepPng from './rooms/keep.png?no-inline';
import rangePng from './rooms/range.png?no-inline';
import propsPng from './siderooms-props.png';

// Warm the paintings at import, as rooms.gen.ts warms the hall's: the first crossing into a
// room otherwise shows its veil and nothing else until the PNG lands, 0.3-1.5 s on the
// owner's own route.
if (typeof Image !== 'undefined') {
  for (const src of [secretPng, keepPng, rangePng, propsPng]) new Image().src = src;
}
import type { ImgRect, RoomLight, WorldRect } from './rooms.gen';

export type SideRoomName = 'secret' | 'keep' | 'range';

/** The three doorways a seat can stand at, drawn open: the two painted arches and the stair. */
export type DoorKind = 'west' | 'east' | 'stairs';
/** Everything in the props atlas: the three open doorways and the range's straw man. */
export type PropKind = DoorKind | 'dummy';

export interface SideRoomArt {
  /** The chamber, its floor on the chain's block. Mount with `imageRendering: 'auto'`. */
  readonly img: ImgRect;
  /** The painted floor, which `SideRooms.tsx` holds equal to the chain's block at boot. */
  readonly floor: WorldRect;
  /** The torches (and the vault's glow), for `roomGlow`. */
  readonly lights: readonly RoomLight[];
  /** Captions: centre x, baseline y. */
  readonly labels: readonly { x: number; y: number; text: string }[];
  /** The painted doorway in the LOBBY the room is knocked on: the glow when a seat stands at it. */
  readonly archLobby: WorldRect;
  /** The painted doorway in the ROOM it is left by: the glow when a seat stands at the exit. */
  readonly archRoom: WorldRect;
  /** Which open frame each doorway shows: `archLobby`'s and `archRoom`'s. */
  readonly doorLobby: DoorKind;
  readonly doorRoom: DoorKind;
  /** Where the room's furniture takes text or a picture: tablets, the chest, the mirror, the slabs. */
  readonly anchors: Readonly<Record<string, WorldRect>>;
}

export const SIDE_ROOM_ART: Readonly<Record<SideRoomName, SideRoomArt>> = {
  secret: {
    img: { src: secretPng, x: 291.623, y: 567.547, w: 440.755, h: 268.679 },
    floor: { x: 352, y: 640, w: 320, h: 160 },
    lights: [
      { x: 385.811, y: 635.17, r: 57.3849, color: '#ffef7e' },
      { x: 635.774, y: 635.17, r: 57.3849, color: '#ffef7e' },
    ],
    labels: [
      { x: 445.585, y: 691.924, text: 'SOLANA' },
      { x: 578.415, y: 691.924, text: 'MAGICBLOCK' },
      { x: 512, y: 791.547, text: 'every step and every arrow is a transaction' },
    ],
    archLobby: { x: 19.396, y: 682.431, w: 45.9079, h: 72.4862 },
    archRoom: { x: 679.245, y: 677.434, w: 45.8868, h: 72.4528 },
    doorLobby: 'west',
    doorRoom: 'east',
    anchors: {},
  },
  keep: {
    img: { src: keepPng, x: 243.623, y: 599.547, w: 536.755, h: 300.679 },
    floor: { x: 304, y: 672, w: 416, h: 192 },
    lights: [
      { x: 318.491, y: 667.17, r: 57.3849, color: '#ffef7e' },
      { x: 703.094, y: 667.17, r: 57.3849, color: '#ffef7e' },
      { x: 689.811, y: 704.604, r: 20.5378, color: '#f2cf6b' },
    ],
    labels: [
      { x: 512, y: 674.415, text: 'RECORDS' },
      { x: 689.811, y: 680.453, text: 'VAULT' },
      { x: 396.377, y: 798.793, text: 'ARMOURY' },
      { x: 512, y: 855.547, text: 'what the chain remembers, what pays for it, who you are' },
    ],
    archLobby: { x: 958.696, y: 682.431, w: 45.9079, h: 72.4862 },
    archRoom: { x: 250.868, y: 725.132, w: 45.8868, h: 72.4528 },
    doorLobby: 'east',
    doorRoom: 'west',
    anchors: {
      tablet0: { x: 429.585, y: 611.623, w: 43.4717, h: 48.3019 },
      tablet1: { x: 489.962, y: 611.623, w: 43.4717, h: 48.3019 },
      tablet2: { x: 550.34, y: 611.623, w: 43.4717, h: 48.3019 },
      chest: { x: 651.17, y: 725.132, w: 77.283, h: 21.7358 },
      mirror: { x: 383.698, y: 680.453, w: 53.1321, h: 94.1887 },
    },
  },
  range: {
    img: { src: rangePng, x: 179.623, y: 599.547, w: 664.755, h: 300.679 },
    floor: { x: 240, y: 672, w: 544, h: 192 },
    lights: [
      { x: 273.811, y: 667.17, r: 57.3849, color: '#ffef7e' },
      { x: 747.774, y: 667.17, r: 57.3849, color: '#ffef7e' },
    ],
    labels: [
      { x: 395.774, y: 663.547, text: 'THE RANGE' },
      { x: 512, y: 855.547, text: 'loose at the straw · every arrow is a transaction' },
    ],
    archLobby: { x: 477.267, y: 921.635, w: 72.4862, h: 54.3646 },
    archRoom: { x: 483.925, y: 617.66, w: 72.4528, h: 54.3396 },
    doorLobby: 'stairs',
    doorRoom: 'stairs',
    anchors: {
      dummy0: { x: 689.811, y: 684.076, w: 26.566, h: 53.1321 },
      dummy1: { x: 689.811, y: 741.434, w: 26.566, h: 53.1321 },
      dummy2: { x: 689.811, y: 798.793, w: 26.566, h: 53.1321 },
    },
  },
};

/** The props' rects in `siderooms-props.png`: each arch with its leaf gone, the stair lit, the straw man. */
export const PROP_FRAMES: Readonly<Record<PropKind, { x: number; y: number; w: number; h: number }>> = { west: { x: 0, y: 0, w: 76, h: 120 }, east: { x: 76, y: 0, w: 76, h: 120 }, stairs: { x: 152, y: 0, w: 120, h: 90 }, dummy: { x: 272, y: 0, w: 44, h: 88 } };

const PROP_IMG = `<image href="${propsPng}" width="316" height="120"/>`;

/** The `<defs>` markup for the props, mounted once by whichever component owns the arena `<svg>`. */
export const PROP_DEFS =
  `<symbol id="door-west-open" viewBox="0 0 76 120">${PROP_IMG}</symbol>` +
  `<symbol id="door-east-open" viewBox="76 0 76 120">${PROP_IMG}</symbol>` +
  `<symbol id="door-stairs-open" viewBox="152 0 120 90">${PROP_IMG}</symbol>` +
  `<symbol id="range-dummy" viewBox="272 0 44 88">${PROP_IMG}</symbol>`;
