// @generated from assets/sprites/reliquary.webp by `python3 tools/gen_boss.py` -- DO NOT EDIT.
//
// Painted limbs use the reference rig's world-space boxes. Only UVs scale with art resolution.
import atlas from '../../../assets/sprites/boss_parts.webp';

/** The atlas URL. Vite hashes the file under `/assets/`; it is never inlined. */
export const BOSS_ATLAS: string = atlas;
/** The atlas bitmap, in atlas pixels -- the `<image>`'s own width and height. */
export const ATLAS_W = 2024;
export const ATLAS_H = 3240;
/** The ash row: add to a cell's `ay` for the same cell charred -- what a torn-off limb is drawn from. */
export const ASH_DY = 1620;
/** Atlas pixels per world unit in the registered painting. */
export const ATLAS_SCALE = 4;

export interface BossPart {
  readonly name: string;
  /** The `Boss.parts` slot, or `null` for a rig-only group (`torso`, `core`). */
  readonly index: number | null;
  /** The cell's top-left in the atlas, in atlas pixels; the cell is `w * ATLAS_SCALE` by `h * ATLAS_SCALE`. */
  readonly ax: number;
  readonly ay: number;
  /** The part's tight box on the crop canvas, in crop pixels (= arena units at `--scale 1`). */
  readonly w: number;
  readonly h: number;
  readonly cx: number;
  readonly cy: number;
}

/** Paint order, back to front. */
export const BOSS_PARTS: readonly BossPart[] = [
  { name: 'torso', index: null, ax: 0, ay: 0, w: 281, h: 296, cx: 14, cy: 1 },
  { name: 'claws', index: 8, ax: 0, ay: 1184, w: 76, h: 109, cx: 192, cy: 186 },
  { name: 'mace', index: 7, ax: 828, ay: 1184, w: 59, h: 102, cx: 31, cy: 190 },
  { name: 'core', index: null, ax: 1196, ay: 1184, w: 65, h: 65, cx: 112, cy: 162 },
  { name: 'beast_r', index: 6, ax: 304, ay: 1184, w: 131, h: 107, cx: 184, cy: 80 },
  { name: 'wolf_l', index: 5, ax: 1624, ay: 0, w: 100, h: 116, cx: 12, cy: 79 },
  { name: 'crown', index: 4, ax: 1124, ay: 0, w: 125, h: 118, cx: 110, cy: 1 },
  { name: 'thorn3', index: 3, ax: 1064, ay: 1184, w: 33, h: 83, cx: 244, cy: 170 },
  { name: 'thorn2', index: 2, ax: 1708, ay: 1184, w: 50, h: 24, cx: 1, cy: 229 },
  { name: 'thorn1', index: 1, ax: 1564, ay: 1184, w: 36, h: 52, cx: 218, cy: 57 },
  { name: 'thorn0', index: 0, ax: 1456, ay: 1184, w: 27, h: 59, cx: 80, cy: 48 },
];

/** The skull's two eyes, in crop pixels -- the bright blocks the painting lights from within. */
export const EYES_PX: readonly (readonly [number, number])[] = [[138, 142], [152, 142]];
