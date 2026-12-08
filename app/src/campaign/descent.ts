import type { Gift } from './floors';

export const WORLD = { width: 960, height: 540, left: 116, right: 844, top: 200, bottom: 464 };
export const GATE = { x: 480, y: 210 };
export const RELIC = { x: 710, y: 330 };
export const SUPER_MAX = 100;
export const HEARTBURST_RADIUS = 245;
export const HEARTBURST_TIME = .55;
export const HEARTBURST_BONUS = 3;
type Point = { x: number; y: number };
type Kind = 'sentinel' | 'cantor' | 'heart';
export interface Enemy extends Point {
  kind: Kind; hp: number; maxHp: number; cooldown: number; windup: number;
  target: Point; strikes: number; hit: number;
}
export interface Bolt extends Point { vx: number; vy: number; hostile: boolean; life: number }
export interface Spark extends Point { dx: number; dy: number; life: number; color: string }
export type Cue = 'loose' | 'hurt' | 'partBreak' | 'hitPart' | 'gate' | 'win' | 'lose' | 'volley' | 'slamWarn' | 'slam' | 'chargeReady' | 'superReady' | 'looseSuper';
export interface Run {
  phase: 'ready' | 'play' | 'gift' | 'fallen' | 'won';
  floor: number; gifts: Gift[]; elapsed: number; hero: Point; hp: number; maxHp: number;
  facing: Point; aim: Point; moving: boolean; invulnerable: number; draw: number; dash: number; dodgeCooldown: number;
  charge: number; combo: number; comboLeft: number; precisionWindow: number; perfectFlash: number;
  heartburst: (Point & { life: number }) | null;
  enemies: Enemy[]; bolts: Bolt[]; sparks: Spark[]; kills: number; relic: boolean;
}
export interface Input { dx: number; dy: number; fire: boolean; dodge: boolean; use: boolean; super?: boolean }

const spawns: readonly (readonly [Kind, number, number])[][] = [
  [['sentinel', 278, 292], ['sentinel', 647, 265], ['sentinel', 510, 227]],
  [['sentinel', 302, 318], ['cantor', 641, 286], ['cantor', 385, 247]],
  [['heart', 480, 285]],
];

export function newRun(gifts: Gift[] = []): Run {
  const floor = gifts.length;
  const maxHp = 6 + gifts.filter((g) => g === 'vitality').length * 3;
  const hero = { x: 480, y: 407 };
  return {
    floor, gifts, phase: 'ready', elapsed: 0, hero, hp: maxHp, maxHp, facing: { x: 0, y: -1 }, aim: { x: 0, y: -1 },
    moving: false, invulnerable: 0, draw: 0, dash: 0, dodgeCooldown: 0,
    charge: Math.min(SUPER_MAX, gifts.filter((g) => g === 'resonance').length * 50), combo: 0, comboLeft: 0, precisionWindow: 0, perfectFlash: 0, heartburst: null,
    enemies: spawns[floor]!.map(([kind, x, y], i) => {
      const hp = kind === 'heart' ? 54 : kind === 'cantor' ? 3 : 4;
      return { kind, x, y, hp, maxHp: hp, cooldown: kind === 'heart' ? .7 : 1.6 + i * .48, windup: 0, target: { ...hero }, strikes: kind === 'heart' ? 1 : 0, hit: 0 };
    }),
    bolts: [], sparks: [], kills: 0, relic: false,
  };
}

export function distance(a: Point, b: Point) { return Math.hypot(a.x - b.x, a.y - b.y); }
export function gateOpen(s: Run) { return s.enemies.length === 0 && (s.floor !== 1 || s.relic); }
export function interaction(s: Run) {
  if (s.enemies.length > 0 || s.floor === 2) return null;
  if (s.floor === 1 && !s.relic) return distance(s.hero, RELIC) < 56 ? 'Take the chapel seal' : null;
  return distance(s.hero, GATE) < 57 ? 'Descend' : null;
}

function toward(from: Point, to: Point): Point {
  const length = distance(from, to) || 1;
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}
const bound = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
function move(p: Point, dx: number, dy: number) {
  p.x = bound(p.x + dx, WORLD.left, WORLD.right);
  p.y = bound(p.y + dy, WORLD.top, WORLD.bottom);
}
function burst(s: Run, p: Point, color: string, count: number) {
  for (let i = 0; i < count; i++) {
    const angle = i * 2.4 + s.elapsed;
    s.sparks.push({ x: p.x, y: p.y - 14, dx: Math.cos(angle) * (32 + i * 5), dy: -22 + Math.sin(angle) * 44, life: .39, color });
  }
}
function charge(s: Run, amount: number, cues: Cue[]) {
  if (s.charge === SUPER_MAX) return;
  s.charge = Math.min(SUPER_MAX, s.charge + amount);
  if (s.charge === SUPER_MAX) cues.push('superReady');
}
function breakCombo(s: Run) { s.combo = 0; s.comboLeft = 0; }
function strike(s: Run, e: Enemy, damage: number, cues: Cue[]) {
  e.hp -= damage; e.hit = .14;
  burst(s, e, e.kind === 'cantor' ? '#82e1c5' : '#f6c47a', e.hp > 0 ? 5 : 14);
  if (e.hp <= 0) { s.kills++; cues.push('partBreak'); } else cues.push('hitPart');
}
function harm(s: Run, damage: number, cues: Cue[]) {
  if (s.hp <= 0) return;
  if (s.invulnerable > 0) {
    if (s.precisionWindow > 0) {
      s.precisionWindow = 0;
      s.perfectFlash = .65;
      charge(s, 32, cues); burst(s, s.hero, '#a8ffdf', 18); cues.push('chargeReady');
    }
    return;
  }
  breakCombo(s);
  s.hp = Math.max(0, s.hp - damage);
  s.invulnerable = .88;
  burst(s, s.hero, '#ff8e7a', 12);
  cues.push('hurt');
  if (!s.hp) { s.phase = 'fallen'; cues.push('lose'); }
}
function shoot(s: Run, origin: Point, angle: number, hostile: boolean) {
  const speed = hostile ? 145 : 480;
  s.bolts.push({ ...origin, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, hostile, life: hostile ? 3.4 : 1.8 });
}

function enemyTurn(s: Run, e: Enemy, dt: number, cues: Cue[]) {
  const gap = distance(s.hero, e);
  e.hit = Math.max(0, e.hit - dt);
  if (e.windup > 0) {
    e.windup -= dt;
    if (e.windup > 0) return;
    if (e.kind === 'sentinel') {
      const dir = toward(e, e.target);
      move(e, dir.x * Math.min(24, gap), dir.y * Math.min(24, gap));
      if (distance(e, s.hero) < 37) harm(s, 1, cues);
    } else if (e.kind === 'heart' && e.strikes % 2 === 0) {
      burst(s, e.target, '#ff8275', 24);
      if (distance(e.target, s.hero) < 62) harm(s, 3, cues);
      cues.push('slam');
    } else {
      const angle = Math.atan2(e.target.y - e.y, e.target.x - e.x);
      shoot(s, e, angle, true);
      if (e.kind === 'heart') {
        shoot(s, e, angle - .27, true);
        shoot(s, e, angle + .27, true);
      }
      cues.push('volley');
    }
    return;
  }
  const dir = toward(e, s.hero);
  const stand = e.kind === 'sentinel' ? 28 : 155;
  if (gap > stand) {
    const speed = e.kind === 'sentinel' ? 42 : e.kind === 'cantor' ? 23 : 13;
    move(e, dir.x * speed * dt, dir.y * speed * dt);
  }
  e.cooldown -= dt;
  if (e.cooldown <= 0 && (e.kind !== 'sentinel' || gap < 51)) {
    e.strikes++;
    e.windup = e.kind === 'heart' ? .83 : .52;
    e.target = { ...s.hero };
    e.cooldown = e.kind === 'sentinel' ? 1 : e.kind === 'heart' && e.hp <= e.maxHp / 2 ? .78 : 1.45;
    if (e.kind === 'heart') cues.push('slamWarn');
  }
}

function animateEffects(s: Run, dt: number) {
  if (s.heartburst && (s.heartburst.life -= dt) <= 0) s.heartburst = null;
  s.perfectFlash = Math.max(0, s.perfectFlash - dt);
  for (const p of s.sparks) { p.x += p.dx * dt; p.y += p.dy * dt; p.dy += dt * 122; p.life -= dt; }
  s.sparks = s.sparks.filter((p) => p.life > 0);
}

function step(s: Run, input: Input, dt: number, cues: Cue[]) {
  animateEffects(s, dt);
  if (s.phase !== 'play') return;
  const hadEnemies = s.enemies.length > 0;
  s.elapsed += dt;
  s.invulnerable = Math.max(0, s.invulnerable - dt);
  s.dodgeCooldown = Math.max(0, s.dodgeCooldown - dt);
  s.draw = Math.max(0, s.draw - dt);
  s.precisionWindow = Math.max(0, s.precisionWindow - dt);
  s.comboLeft = Math.max(0, s.comboLeft - dt);
  if (!s.comboLeft) s.combo = 0;
  const length = Math.hypot(input.dx, input.dy);
  s.moving = length > 0;
  if (length && s.dash <= 0) s.facing = { x: input.dx / length, y: input.dy / length };
  if (input.dodge && s.dodgeCooldown === 0) {
    // Damage grace cannot earn a precision reward by dodging into a second attack.
    s.precisionWindow = s.invulnerable === 0 ? .13 : 0;
    s.dash = .18; s.dodgeCooldown = 1.7; s.invulnerable = Math.max(.26, s.invulnerable);
    burst(s, s.hero, '#9ac5b2', 8);
  }
  if (s.dash > 0 || length) {
    const speed = s.dash > 0 ? 330 : 127;
    move(s.hero, s.facing.x * speed * dt, s.facing.y * speed * dt);
  }
  s.dash = Math.max(0, s.dash - dt);
  if (input.super && s.charge === SUPER_MAX && s.enemies.length) {
    s.charge = 0;
    s.heartburst = { ...s.hero, life: HEARTBURST_TIME };
    s.bolts = s.bolts.filter((bolt) => !bolt.hostile);
    const damage = 4 + HEARTBURST_BONUS * s.gifts.filter((g) => g === 'resonance').length;
    for (const e of s.enemies) {
      if (distance(s.hero, e) <= HEARTBURST_RADIUS) strike(s, e, damage, cues);
    }
    s.enemies = s.enemies.filter((e) => e.hp > 0);
    burst(s, s.hero, '#f5d2a5', 26); cues.push('looseSuper');
  }
  if (input.fire && s.draw === 0) {
    const nearest = s.enemies.reduce<Enemy | undefined>((best, e) => !best || distance(e, s.hero) < distance(best, s.hero) ? e : best, undefined);
    const dir = nearest ? toward(s.hero, nearest) : s.facing;
    s.aim = dir;
    if (!s.dash && !length) s.facing = dir;
    shoot(s, s.hero, Math.atan2(dir.y, dir.x), false);
    s.draw = .38;
    cues.push('loose');
  }
  for (const e of s.enemies) enemyTurn(s, e, dt, cues);
  if (s.phase !== 'play') return;
  for (const b of s.bolts) {
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.hostile) {
      if (distance(b, s.hero) < 14) { harm(s, 1, cues); b.life = 0; }
    } else {
      const e = s.enemies.find((e) => e.hp > 0 && distance(b, e) < (e.kind === 'heart' ? 35 : 17));
      if (e) {
        strike(s, e, 1 + s.gifts.filter((g) => g === 'fletching').length, cues);
        s.combo++; s.comboLeft = 1.35;
        charge(s, 14 + (s.combo % 3 === 0 ? 8 : 0), cues);
        b.life = 0;
      } else if (b.life <= 0 || !inside(b)) breakCombo(s);
    }
  }
  s.bolts = s.bolts.filter((b) => b.life > 0 && inside(b));
  s.enemies = s.enemies.filter((e) => e.hp > 0);
  if (s.phase !== 'play') return;
  if (hadEnemies && s.enemies.length === 0) {
    s.bolts = [];
    if (s.floor === 2) { s.phase = 'won'; cues.push('win'); }
    else cues.push('gate');
  }
  if (input.use && interaction(s)) {
    if (s.floor === 1 && !s.relic) { s.relic = true; cues.push('chargeReady'); }
    else { s.phase = 'gift'; cues.push('gate'); }
  }
}

function inside(b: Bolt) { return b.x > 55 && b.x < 905 && b.y > 145 && b.y < 510; }

export function advance(s: Run, input: Input, dt: number): Cue[] {
  const cues: Cue[] = [];
  if (s.phase === 'ready' && (input.dx || input.dy || input.fire || input.dodge || input.use || (input.super && s.charge === SUPER_MAX))) s.phase = 'play';
  const hasEffects = s.sparks.length > 0 || s.heartburst !== null || s.perfectFlash > 0;
  if ((s.phase !== 'play' && !hasEffects) || !Number.isFinite(dt) || dt <= 0) return cues;
  // A 60 Hz frame runs the same two collision/dodge samples as two 120 Hz frames.
  // Keys such as Q and E apply only on the first sample of the rendered frame.
  const count = Math.ceil(dt * 120);
  const held = count > 1 ? { ...input, super: false, dodge: false, use: false } : input;
  for (let i = 0; i < count; i++) step(s, i === 0 ? input : held, dt / count, cues);
  return cues;
}
