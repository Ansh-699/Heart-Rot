// HEARTROT_TREASURY=<public treasury address> pnpm program:build
// PW_HOME=/path/to/playwright-install node scripts/dungeon-e2e.mjs http://127.0.0.1:5173
// SCREENSHOT=/tmp/heartrot-raid.png saves the actual co-op boss fight.
import assert from 'node:assert/strict';
import { enterWestGate, joinGuest, openBrowser, startSandbox, waitFor } from './raid-sandbox.mjs';

const url = process.argv[2] || 'http://127.0.0.1:5173';
const sandbox = await startSandbox({ partHp: [25, 25, 25, 60, 60, 60, 60, 60, 60], coreHp: 360 });
let browser;
const button = (page, name) => page.getByRole('button', { name, exact: true });
const charge = page => page.getByRole('meter', { name: 'Heartburst charge' }).evaluate(el => el.value);
async function nextTick(page, amount = 9) {
  const tick = await sandbox.advanceTicks(amount);
  await page.getByRole('img', { name: new RegExp('Boss arena, tick ' + tick + ',') }).waitFor();
}
async function shot(page, seat) {
  await nextTick(page);
  const before = (await sandbox.slot(seat)).lastShotTick;
  await page.keyboard.press('Space');
  return waitFor(async () => {
    const updated = await sandbox.slot(seat);
    return updated.lastShotTick > before && updated;
  }, 'acknowledged archer shot');
}

try {
  browser = await openBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(12000);
  await sandbox.connect(page, url);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await button(page, 'How to play').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Hard' }).click();
  await page.getByRole('heading', { name: 'East gate' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Enter raid' }).click();

  await button(page, 'Leaderboard').click();
  await page.getByRole('cell', { name: 'Test Knight' }).waitFor();
  await button(page, 'Back').click();
  await page.route(new URL('/api/leaderboard', url).href, route => route.fulfill({ json: {} }));
  await button(page, 'Leaderboard').click();
  await page.getByText(/leaderboard did not answer/i).waitFor();
  await button(page, 'Back').click();
  await page.unroute(new URL('/api/leaderboard', url).href);

  // The first request is a full arena, the retry signs a fresh proof and takes a real seat.
  await page.route(new URL('/api/session/init', url).href, route => route.fulfill({ status: 409, json: { error: 'arena_full' } }), { times: 1 });
  await button(page, 'Play as guest').click();
  await page.getByText(/all 20 seats are taken/i).waitFor();
  await button(page, 'Try again').click();
  await page.getByRole('meter', { name: 'your health' }).waitFor();

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await joinGuest(phone, url, sandbox, 1);
  assert.notEqual(sandbox.sessions[0], sandbox.sessions[1]);
  await page.getByLabel('seat 1, in the lobby').waitFor({ state: 'attached' });
  assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'raid hall overflows the phone');
  await enterWestGate(page, sandbox, 0);
  await phone.getByLabel('seat 0, in the pit').waitFor({ state: 'attached' });
  await enterWestGate(phone, sandbox, 1);
  await page.getByLabel('seat 1, in the pit').waitFor({ state: 'attached' });

  const shutterOffsets = client => client.locator('.hr-core-guard').evaluateAll(leaves =>
    leaves.map(leaf => {
      const transform = getComputedStyle(leaf).transform;
      return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).e;
    }));
  for (const client of [page, phone]) {
    await client.locator('.hr-core-guard').last().waitFor({ state: 'attached' });
    assert.deepEqual(await shutterOffsets(client), [0, 0]);
  }

  // The first shooter is the phone. Both browsers must see its acknowledged bow release.
  // The phone keeps the informative poses while its ambient and body motion are reduced.
  await Promise.all([
    page.waitForFunction(() => document.querySelector('.ranger-posture[data-pose="loose"][data-motion="full"]') !== null),
    phone.waitForFunction(() => document.querySelector('.ranger-posture[data-pose="loose"][data-motion="reduced"]') !== null),
    shot(phone, 1),
  ]);
  assert((await sandbox.slot(1)).damageDealt > 0);
  assert.equal(await phone.locator('#boss-arena .hrl-flame').first().evaluate(el => getComputedStyle(el).animationName), 'none');
  await nextTick(phone);
  await button(phone, 'Dodge').tap();
  await waitFor(async () => (await sandbox.slot(1)).combatWord >>> 24, 'touch dodge');
  assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'boss HUD overflows the phone');

  // Repeated signed hits earn both the combo charge and the broken-part reward.
  for (let n = 0; n < 12 && (await charge(page)) < 100; n++) await shot(page, 0);
  assert.equal(await charge(page), 100);
  assert((await sandbox.bossState()).parts.some(hp => hp === 0));
  await button(page, 'Choose Vitality').click();
  await waitFor(async () => (await sandbox.slot(0)).hpMax === 174, 'Vitality health increase');
  await page.locator('[aria-label="your health"][aria-valuemax="174"]').waitFor();
  await button(phone, 'Choose Fletching').tap();
  await waitFor(async () => ((await sandbox.slot(1)).combatWord >>> 16 & 3) === 1, 'second archer Fletching');
  const beforeBurst = (await sandbox.slot(0)).damageDealt;
  await page.keyboard.press('q');
  await waitFor(async () => (await sandbox.slot(0)).damageDealt > beforeBurst, 'Heartburst area damage');
  await waitFor(async () => (await charge(page)) === 0, 'authoritative Heartburst charge spent');
  await nextTick(page);
  await page.keyboard.press('Shift');
  await waitFor(async () => (await sandbox.slot(0)).combatWord >>> 24, 'keyboard dodge');

  // Release the bow after the real hold duration. Keep the fixture clock visible at both clients.
  await nextTick(page);
  await page.keyboard.down('Space');
  try {
    for (let i = 0; i < 7; i++) {
      await page.waitForTimeout(475);
      await nextTick(page, 5);
    }
  } finally { await page.keyboard.up('Space'); }
  await waitFor(async () => (await sandbox.slot(0)).superShot, 'accepted piercing super shot');
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });
  await button(page, 'Choose Resonance').click();
  await waitFor(async () => ((await sandbox.slot(0)).combatWord >>> 18 & 3) === 3, 'second earned blessing');

  assert.equal((await sandbox.bossState()).ventOpen, 1);
  for (const client of [page, phone]) {
    await waitFor(async () => {
      const [left, right] = await shutterOffsets(client);
      return left < 0 && right > 0;
    }, 'open vent retracts both shutter leaves');
  }
  for (let n = 0; n < 35 && (await sandbox.bossState()).coreHp > 0; n++) await shot(page, 0);
  assert.equal((await sandbox.bossState()).coreHp, 0, 'the compiled program records the core kill');
  for (const client of [page, phone]) {
    await client.getByText('Heartrot fell', { exact: true }).waitFor();
    await client.getByLabel('damage by raider').waitFor();
  }

  for (const seat of [0, 1]) {
    const records = await sandbox.transactions(seat);
    const find = (tag, predicate = () => true) => records.find(tx => tx.data[0] === tag && tx.data[1] === seat && predicate(tx.data));
    const proof = { move: find(6), gate: find(5), shot: find(7), dodge: find(18, d => d[2] === 0) };
    if (seat === 0) Object.assign(proof, { heartburst: find(18, d => d[2] === 1), vitality: find(18, d => d[2] === 3), secondResonance: find(18, d => d[2] === 7), super: find(7, d => d[4] === 2) });
    else proof.fletching = find(18, d => d[2] === 2);
    for (const [action, tx] of Object.entries(proof)) assert(tx, 'missing confirmed ' + action + ' for seat ' + seat);
    console.log(JSON.stringify({ localProgram: sandbox.programId, sha256: sandbox.sha256, seat, publicKey: sandbox.sessions[seat], confirmed: proof }));
  }
  const old = await browser.newPage();
  await sandbox.connect(old, url);
  const legacy = new URL(url);
  legacy.searchParams.set('mode', 'solo');
  await old.goto(legacy.href, { waitUntil: 'domcontentloaded' });
  await button(old, 'Play as guest').waitFor();
  assert.equal(new URL(old.url()).searchParams.get('mode'), 'raid');
  assert.deepEqual(sandbox.errors, []);
  console.log('Passed two-client co-op combat, signed gate movement, bows, earned Heartburst and both blessing ranks, keyboard and touch dodge, visible heart shutters on both clients, shared boss victory, guest retry, legacy route and leaderboard states. Offline SVM seeded the fight and supplied its tick clock.');
} finally {
  await browser?.close();
  await sandbox.close();
}
