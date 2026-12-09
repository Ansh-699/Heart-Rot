/** Mirrors programs/heartrot/src/ossuary.rs in arena world units. */
export const OSSUARY_LOCKS = [{ x: 92, y: 390 }, { x: 930, y: 390 }] as const;
export const OSSUARY_SENTRIES = [{ x: 160, impact: 0 }, { x: 864, impact: 30 }] as const;
export const OSSUARY_SENTRY_PERIOD = 60;
export const OSSUARY_LANE_RADIUS = 38;
// Length of a missed shot tracer, in arena world units.
export const OSSUARY_LOCK_RANGE = 1024;
export const OSSUARY_REVEAL_TICKS = 30;

export function ossuaryExit(x: number, y: number): boolean {
  return x >= 464 && x <= 560 && y >= 192 && y <= 224;
}

export function ossuaryStandable(x: number, y: number, broken: number): boolean {
  return (x >= 64 && x <= 960 && ((y >= 416 && y <= 576) || (y >= 208 && y <= 268)))
    || (broken === 3 && x >= 448 && x <= 576 && y >= 268 && y <= 416)
    || ossuaryExit(x, y);
}

function onSouthBank(x: number, y: number) {
  return y >= 416 && y <= 576 && x >= 64 && x <= 960;
}

type OssuaryLock = typeof OSSUARY_LOCKS[number];

export function nearestOssuaryLock(x: number, y: number, broken: number): OssuaryLock | undefined {
  if (!onSouthBank(x, y)) return undefined;
  let nearest: OssuaryLock | undefined;
  let bestDistance = Infinity;
  for (const [index, lock] of OSSUARY_LOCKS.entries()) {
    if (broken & (1 << index)) continue;
    const distance = (lock.x - x) ** 2 + (lock.y - y) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      nearest = lock;
    }
  }
  return nearest;
}

export function ossuaryAim(x: number, y: number, broken: number): readonly [number, number] | null {
  const lock = nearestOssuaryLock(x, y, broken);
  if (!lock) return null;
  const dx = lock.x - x;
  const dy = lock.y - y;
  const distance = Math.hypot(dx, dy);
  return [Math.round(127 * dx / distance), Math.round(127 * dy / distance)];
}

/** A lock hit uses the same forward projection and cross product as the signed shot. */
export function ossuaryLockInRay(x: number, y: number, dx: number, dy: number, broken = 0) {
  if (!onSouthBank(x, y)) return undefined;
  let excluded = broken;
  for (const [index, lock] of OSSUARY_LOCKS.entries()) {
    const rx = lock.x - x;
    const ry = lock.y - y;
    const cross = rx * dy - ry * dx;
    if (rx * dx + ry * dy <= 0 || cross * cross > 26 ** 2 * (dx * dx + dy * dy)) {
      excluded |= 1 << index;
    }
  }
  return nearestOssuaryLock(x, y, excluded);
}
