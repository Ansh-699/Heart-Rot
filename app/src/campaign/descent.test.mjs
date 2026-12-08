// Run with Node 22.18+ using node --test app/src/campaign/descent.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { advance, distance, GATE, gateOpen, interaction, newRun, RELIC, WORLD } from './descent.ts';
import { readGifts } from './floors.ts';

const idle = { dx: 0, dy: 0, fire: false, dodge: false, use: false };
const tick = (s, input = {}) => advance(s, { ...idle, ...input }, 1 / 60);
function walk(s, destination) {
  for (let i = 0; distance(s.hero, destination) > 3 && i < 1000; i++) {
    tick(s, { dx: destination.x - s.hero.x, dy: destination.y - s.hero.y });
  }
  assert.ok(distance(s.hero, destination) <= 3);
}
function clear(s) {
  for (let i = 0; s.enemies.length && i < 2400 && s.hp > 0; i++) {
    const slam = s.enemies.some((e) => e.kind === 'heart' && e.strikes % 2 === 0 && e.windup > 0 && distance(s.hero, e.target) < 71);
    tick(s, { fire: true, dx: slam ? (s.hero.x < 650 ? 1 : -1) : 0, dodge: slam });
  }
  assert.equal(s.enemies.length, 0, `Floor ${s.floor + 1} must be winnable`);
}
test('descend by clearing each floor, collecting the chapel seal, and killing the Heart', () => {
  const first = newRun();
  assert.deepEqual(tick(first, { super: true }), []);
  assert.equal(first.phase, 'ready', 'an unearned super does not start the encounter');
  for (let n = 0; n < 600; n++) tick(first);
  assert.equal(first.phase, 'ready');
  assert.equal(first.hp, first.maxHp);
  tick(first, { use: true });
  assert.equal(first.phase, 'play');
  assert.equal(gateOpen(first), false);
  clear(first);
  assert.equal(first.kills, 3);
  assert.equal(first.charge, 100);
  assert.ok(!tick(first, { super: true }).includes('looseSuper'));
  assert.equal(first.charge, 100, 'an empty room cannot consume a banked burst');
  walk(first, GATE);
  assert.equal(interaction(first), 'Descend');
  tick(first, { use: true });
  assert.equal(first.phase, 'gift');

  const second = newRun(['fletching']);
  assert.equal(second.floor, 1);
  clear(second);
  walk(second, GATE);
  tick(second, { use: true });
  assert.equal(second.phase, 'play');
  walk(second, RELIC);
  assert.equal(interaction(second), 'Take the chapel seal');
  tick(second, { use: true });
  assert.equal(second.relic, true);
  walk(second, GATE);
  tick(second, { use: true });
  assert.equal(second.phase, 'gift');

  const exposed = newRun(['fletching', 'fletching']);
  for (let i = 0; i < 1200 && exposed.phase !== 'fallen'; i++) tick(exposed, { fire: true });
  assert.equal(exposed.phase, 'fallen', 'A stationary archer cannot outdamage the Heart');

  const third = newRun([...second.gifts, 'vitality']);
  assert.equal(third.maxHp, 9);
  clear(third);
  assert.equal(third.phase, 'won');
});
test('combat, dodge cooldown, boundaries, checkpoint integrity and floor retry', () => {
  assert.deepEqual(readGifts(['vitality','fletching']), ['vitality','fletching']);
  for (const invalid of [null, {}, 3, ['bad'], ['vitality','vitality','vitality']]) assert.deepEqual(readGifts(invalid), []);
  const s = newRun(['vitality']);
  for (let i = 0; i < 4; i++) tick(s, { dy: 1, dodge: true });
  assert.ok(s.dodgeCooldown > 0 && s.dodgeCooldown < 1.7);
  for (let i = 0; i < 200; i++) tick(s, { dy: 1 });
  assert.equal(s.hero.y, WORLD.bottom);
  for (let i = 0; s.hp > 0 && i < 3600; i++) tick(s);
  assert.equal(s.phase, 'fallen');
  assert.equal(s.hp, 0);
  const retry = newRun(s.gifts);
  assert.equal(retry.floor, s.floor);
  assert.equal(retry.hp, retry.maxHp);
  assert.equal(retry.phase, 'ready');
});

test('a six-hit streak charges Heartburst before the second sentinel falls', () => {
  function simulate(hz) {
    const run = newRun(), cues = [];
    for (let frame = 0; frame < hz * 3; frame++) {
      if (frame === hz * 2.25) {
        assert.equal(run.charge, 100);
        assert.equal(run.combo, 6);
        assert.equal(run.kills, 1);
      }
      cues.push(...advance(run, { ...idle, fire: frame < hz * 2.25, super: frame === hz * 2.25 }, 1 / hz));
    }
    assert.equal(cues.filter(c => c === 'superReady').length, 1);
    assert.equal(cues.filter(c => c === 'looseSuper').length, 1);
    assert.equal(cues.filter(c => c === 'gate').length, 1);
    assert.equal(run.kills, 3);
    assert.equal(run.charge, 0);
    assert.equal(run.heartburst, null);
    return { elapsed: run.elapsed, kills: run.kills, hp: run.hp, combo: run.combo, cues };
  }
  assert.deepEqual(simulate(60), simulate(120));
});

test('only a real hit inside the precision window rewards a dodge, once at either refresh rate', () => {
  const bolt = (p) => ({ ...p, vx: 0, vy: 0, life: 1, hostile: true });
  for (const hz of [60,120]) {
    const run = newRun();
    run.bolts = [bolt(run.hero), bolt(run.hero)];
    const step = (input) => advance(run, { ...idle, ...input }, 1 / hz);
    const cues = step({ dodge: true });
    assert.equal(cues.filter(c => c === 'chargeReady').length, 1);
    assert.equal(run.charge, 32);
    assert.equal(run.hp, 6);
    assert.ok(run.perfectFlash > .6);
    run.bolts.push(bolt(run.hero)); step({});
    assert.equal(run.charge, 32);

    const early = newRun();
    advance(early, { ...idle, dodge: true }, 1 / hz);
    for (let i = 0; i < hz * .15; i++) advance(early, idle, 1 / hz);
    early.bolts.push(bolt(early.hero));
    advance(early, idle, 1 / hz);
    assert.equal(early.charge, 0);
    assert.equal(early.hp, 6, 'late dodge grace still prevents damage');
    for (let i = 0; i < hz * .14; i++) advance(early, idle, 1 / hz);
    early.bolts.push(bolt(early.hero));
    advance(early, idle, 1 / hz);
    assert.equal(early.hp, 5, 'the same projectile damages an unprotected archer');
  }
});

test('Resonance changes starting charge and shockwave damage, preserving older arrow builds', () => {
  for (const [gifts, charge, damage, arrow] of [
    [[], 0, 4, 1], [['fletching'], 0, 4, 2], [['vitality','fletching'], 0, 4, 2],
    [['resonance'], 50, 7, 1], [['resonance','fletching'], 50, 7, 2], [['resonance','resonance'], 100, 10, 1],
  ]) {
    assert.deepEqual(readGifts(gifts), gifts);
    const s = newRun(gifts);
    assert.equal(s.charge, charge);
    const target = { ...s.enemies[0], x: s.hero.x + 20, y: s.hero.y, hp: 30, maxHp: 30 };
    const outside = { ...target, x: s.hero.x + 255 };
    s.enemies = [target, outside]; s.charge = 100;
    s.bolts = [{ ...outside, vx: 0, vy: 0, life: 1, hostile: true }];
    const cast = tick(s, { super: true });
    assert.ok(cast.includes('looseSuper'));
    assert.equal(s.charge, 0, 'a burst cannot recharge itself');
    assert.equal(target.hp, 30 - damage);
    assert.equal(outside.hp, 30);
    assert.equal(s.bolts.length, 0, 'all hostile bolts disperse, including distant ones');
    assert.equal(s.heartburst.x, s.hero.x);
    assert.equal(s.heartburst.y, s.hero.y);
    tick(s, { super: true });
    assert.equal(target.hp, 30 - damage, 'a spent meter cannot cast again');
    s.bolts.push({ ...target, vx: 0, vy: 0, life: 1, hostile: false });
    tick(s);
    assert.equal(target.hp, 30 - damage - arrow);
  }
});

test('misses, incoming damage, and idle time break a hit streak without losing stored charge', () => {
  const s = newRun();
  const bolt = (p, hostile = false) => ({ ...p, vx: 0, vy: 0, life: 1, hostile });
  tick(s, { use: true });
  const hit = () => { s.bolts.push(bolt(s.enemies[0])); tick(s); };
  hit(); hit();
  assert.equal(s.combo, 2); assert.equal(s.charge, 28);
  s.bolts.push(bolt({ x: 12, y: 12 })); tick(s);
  assert.equal(s.combo, 0); assert.equal(s.charge, 28);
  hit(); s.bolts.push(bolt(s.hero, true)); tick(s);
  assert.equal(s.combo, 0); assert.equal(s.charge, 42);
  hit();
  for (let i = 0; i < 84; i++) tick(s);
  assert.equal(s.combo, 0); assert.equal(s.comboLeft, 0); assert.equal(s.charge, 56);
});

test('a finishing shockwave awards victory immediately and its visual lifetime still expires', () => {
  const s = newRun(['resonance','resonance']);
  s.enemies[0].hp = 10;
  const cues = tick(s, { super: true });
  assert.ok(cues.includes('win'));
  assert.equal(s.phase, 'won');
  assert.ok(s.heartburst.life > 0 && s.sparks.length > 0);
  const elapsed = s.elapsed;
  for (let i = 0; i < 36; i++) tick(s);
  assert.equal(s.heartburst, null);
  assert.equal(s.sparks.length, 0);
  assert.equal(s.elapsed, elapsed);
});
