/** Mirrors programs/heartrot/src/ossuary.rs in arena world units. */
export const OSSUARY_LOCKS = [{ x: 92, y: 390 }, { x: 930, y: 390 }] as const;
export const OSSUARY_SENTRIES = [{ x: 160, impact: 0 }, { x: 864, impact: 30 }] as const;
export const OSSUARY_SENTRY_PERIOD = 60;
export const OSSUARY_LANE_RADIUS = 38;
export const OSSUARY_LOCK_RANGE = 208;
export const OSSUARY_REVEAL_TICKS = 30;

export function ossuaryExit(x: number, y: number): boolean {
  return x >= 464 && x <= 560 && y >= 192 && y <= 224;
}

export function ossuaryStandable(x: number, y: number, broken: number): boolean {
  return (x >= 64 && x <= 960 && ((y >= 416 && y <= 576) || (y >= 208 && y <= 268)))
    || (broken === 3 && x >= 448 && x <= 576 && y >= 268 && y <= 416)
    || ossuaryExit(x, y);
}

export function ossuaryAim(x: number, y: number, broken: number): readonly [number, number] | null {
  if (y < 416 || y > 576 || x < 64 || x > 960) return null;
  for (const [index, lock] of OSSUARY_LOCKS.entries()) {
    if (broken & (1 << index)) continue;
    const dx = lock.x - x;
    const dy = lock.y - y;
    const distance = Math.hypot(dx, dy);
    if (distance <= OSSUARY_LOCK_RANGE) {
      return [Math.round(127 * dx / distance), Math.round(127 * dy / distance)];
    }
  }
  return null;
}

/** A lock hit uses the same forward projection and cross product as the signed shot. */
export function ossuaryLockInRay(x: number, y: number, dx: number, dy: number) {
  if (y < 416 || y > 576 || x < 64 || x > 960) return undefined;
  return OSSUARY_LOCKS.find(lock => {
    const rx = lock.x - x;
    const ry = lock.y - y;
    const cross = rx * dy - ry * dx;
    return rx * rx + ry * ry <= OSSUARY_LOCK_RANGE ** 2 && rx * dx + ry * dy > 0
      && cross * cross <= 26 ** 2 * (dx * dx + dy * dy);
  });
}
