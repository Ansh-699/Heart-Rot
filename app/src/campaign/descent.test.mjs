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
  for (let n = 0; n < 600; n++) tick(first);
  assert.equal(first.phase, 'ready');
  assert.equal(first.hp, first.maxHp);
  tick(first, { use: true });
  assert.equal(first.phase, 'play');
  assert.equal(gateOpen(first), false);
  clear(first);
  assert.equal(first.kills, 3);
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
