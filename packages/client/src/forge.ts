import type { ArenaAccount } from './layout';

export const ZONE_FORGE = 6;
export const FORGE_LANTERN = { x: 512, y: 480 } as const;
export const FORGE_LANTERN_RANGE = 80;
export type ForgeEnemy = {
  kind: 'shield' | 'bell' | 'guard';
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  facing: number;
  pose: 'walk' | 'windup' | 'strike' | 'recover' | 'ring' | 'idle';
};
export type ForgeState = {
  started: boolean;
  cleared: boolean;
  enemies: ForgeEnemy[];
  lantern: 'ready' | 'channel' | 'primed' | 'spent';
  channelSeat: number | null;
  primedSeat: number | null;
  channelTicks: number;
  relics: number[];
};

export function decodeForge(byte: (index: number) => number, difficulty: number): ForgeState {
  const enemies: ForgeEnemy[] = [];
  const started = byte(40) !== 0;
  for (let i = 0; started && i < 2 + Math.min(byte(61), 2); i++) {
    const b = 41 + i * 5;
    const clock = byte(b + 4);
    const hp = byte(b + 2);
    enemies.push({
      kind: i === 0 ? 'shield' : i === 1 ? 'bell' : 'guard',
      x: byte(b) * 16,
      y: byte(b + 1) * 16,
      hp,
      facing: byte(b + 3),
      maxHp: i === 2 || i === 3 ? 40 : (i === 0 ? 100 : 70) + Math.min(2, difficulty) * 15,
      pose: !hp
        ? 'idle'
        : i === 1
          ? clock >= 45
            ? 'ring'
            : 'idle'
          : clock === 0
            ? 'walk'
            : clock <= 10
              ? 'windup'
              : clock === 11
                ? 'strike'
                : 'recover',
    });
  }
  const lantern = (['ready', 'channel', 'primed', 'spent'] as const)[byte(62)] ?? 'spent';
  return {
    started,
    cleared: started && enemies.every((e) => e.hp === 0),
    enemies,
    lantern,
    channelSeat: lantern === 'channel' ? byte(63) : null,
    primedSeat: lantern === 'primed' ? byte(63) : null,
    channelTicks: lantern === 'channel' ? byte(65) : 0,
    relics: Array.from({ length: 20 }, (_, i) => byte(69 + i)),
  };
}
export function forgeExit(x: number, y: number) {
  return x >= 464 && x <= 560 && y >= 192 && y <= 224;
}
export function forgeStandable(x: number, y: number) {
  return (x >= 64 && x <= 960 && y >= 256 && y <= 608) || (x >= 464 && x <= 560 && y >= 192 && y <= 256);
}
export function forgeRay(
  x: number,
  y: number,
  dx: number,
  dy: number,
  forge: ForgeState | undefined,
): ForgeEnemy | null {
  if (!dx && !dy) return null;
  let nearest = Infinity;
  let result: ForgeEnemy | null = null;
  for (const enemy of forge?.enemies ?? []) {
    if (!enemy.hp) continue;
    const rx = enemy.x - x,
      ry = enemy.y - y;
    const dist = rx * rx + ry * ry,
      dot = rx * dx + ry * dy,
      cross = rx * dy - ry * dx;
    if (
      dot >= 0 &&
      dot < nearest &&
      dist <= 640 * 640 &&
      cross * cross <= 28 * 28 * (dx * dx + dy * dy)
    ) {
      nearest = dot;
      result = enemy;
    }
  }
  return result;
}
export function forgeAim(
  x: number,
  y: number,
  forge: ForgeState | undefined,
): readonly [number, number] | null {
  let nearest = Infinity;
  let result: readonly [number, number] | null = null;
  for (const enemy of forge?.enemies ?? []) {
    const dx = enemy.x - x,
      dy = enemy.y - y,
      distance = Math.hypot(dx, dy);
    if (enemy.hp && distance <= 640 && distance < nearest) {
      nearest = distance;
      result =
        distance === 0
          ? [0, 127]
          : [Math.round((127 * dx) / distance), Math.round((127 * dy) / distance)];
    }
  }
  return result;
}
export function forgeTrails(arena: ArenaAccount) {
  if ((arena.raidCombatVersion ?? 0) < 4) return [];
  return arena.bullets
    .filter((b) => b.active === 2)
    .map((b) => ({ x: b.x, y: b.y, facing: (b.dx & 255) >> 5, seat: b.dx & 31, ticks: b.dy }));
}
