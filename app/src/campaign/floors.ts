export const FLOORS = [
  { name: 'Ossuary', numeral: 'I', art: '/dungeon/floor-1.webp', enemy: 'Bone sentinels', hue: '#ecb671' },
  { name: 'Drowned Chapel', numeral: 'II', art: '/dungeon/floor-2.webp', enemy: 'Chapel wardens', hue: '#80dccc' },
  { name: 'Heart Vault', numeral: 'III', art: '/dungeon/floor-3.webp', enemy: 'The Undying Heart', hue: '#fa8b92' },
] as const;

export type Gift = 'fletching' | 'vitality' | 'resonance';
export function readGifts(value: unknown): Gift[] {
  if (!Array.isArray(value) || value.length >= FLOORS.length) return [];
  return value.every((g) => g === 'fletching' || g === 'vitality' || g === 'resonance') ? [...value] : [];
}

const SAVE_KEY = 'heartrot.descent.gifts.v1';

export function readCheckpoint(): Gift[] {
  try { return readGifts(JSON.parse(localStorage.getItem(SAVE_KEY) ?? '[]')); }
  catch { return []; }
}

export function saveCheckpoint(gifts: Gift[]) {
  try {
    if (gifts.length) localStorage.setItem(SAVE_KEY, JSON.stringify(gifts));
    else localStorage.removeItem(SAVE_KEY);
  } catch { /* The current run still works when storage is unavailable. */ }
}
