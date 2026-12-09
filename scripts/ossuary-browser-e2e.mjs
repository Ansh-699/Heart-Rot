// Two real browser session keys on offline Surfpool. Start a local build, then run:
// PW_HOME=/path/to/playwright-project node scripts/ossuary-browser-e2e.mjs [appUrl] [heartrot.so]
import assert from 'node:assert/strict';
import { joinGuest, openBrowser, startSandbox, waitFor } from './raid-sandbox.mjs';
const { decodeArena, ossuaryAim, ZONE_ARENA, ZONE_OSSUARY, ZONE_FORGE } = await import('@heartrot/client');

const url = process.argv[2] || 'http://127.0.0.1:5173';
const sandbox = await startSandbox({ expedition: true, binaryPath: process.argv[3] });
let browser, heartbeat;
let clockWrite = Promise.resolve();
const state = async () => decodeArena(await sandbox.fixture.read(sandbox.fixture.arena));
async function walk(page, key, seat, arrived) {
  await page.keyboard.down(key);
  try { await waitFor(async () => arrived(await sandbox.slot(seat)), key + ' for seat ' + seat, 18000); }
  finally { await page.keyboard.up(key); }
}
async function stick(page, dx, dy, arrived) {
  const cdp = await page.context().newCDPSession(page);
  const bounds = await page.locator('#stage').boundingBox();
  const x = Math.round(bounds.x + bounds.width * .28);
  const y = Math.round(bounds.y + bounds.height * .55);
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  try {
    await touch('touchStart', [{ x, y }]);
    await touch('touchMove', [{ x: x + dx * 42, y: y + dy * 42 }]);
    await waitFor(async () => arrived(await sandbox.slot(1)), 'phone stick ' + dx + ',' + dy, 18000);
  } finally {
    await touch('touchEnd', []);
    await cdp.detach();
  }
}
try {
  browser = await openBrowser();
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true,
    hasTouch: true, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  let phone = await mobile.newPage();
  await joinGuest(desktop, url, sandbox, 0);
  await joinGuest(phone, url, sandbox, 1);
  heartbeat = setInterval(() => { clockWrite = clockWrite.then(() => sandbox.advanceTicks(1)); }, 800);
  await walk(desktop, 'ArrowUp', 0, slot => slot.zone === ZONE_OSSUARY);
  await stick(phone, 0, -1, slot => slot.zone === ZONE_OSSUARY);
  for (const page of [desktop, phone]) {
    await page.locator('[data-room="ossuary"][data-locks="0"]').waitFor();
    await page.locator('[data-bridge="raised"]').waitFor({ state: 'attached' });
    await page.getByText('Shoot the chain locks').waitFor();
  }
  assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await walk(desktop, 'ArrowLeft', 0, s => ossuaryAim(s.x, s.y, 0) !== null && s.x < 400);
  await desktop.keyboard.press('Space');
  await waitFor(async () => (await state()).ossuaryLocks === 1, 'western lock shot');
  await phone.locator('[data-room="ossuary"][data-locks="1"]').waitFor();
  const before = await sandbox.slot(1);
  // Simulate a lost phone connection: the release beacon cannot reach the Worker.
  await mobile.setOffline(true);
  await phone.close();
  await mobile.setOffline(false);
  phone = await mobile.newPage();
  await joinGuest(phone, url, sandbox, 1);
  await phone.locator('[data-room="ossuary"][data-locks="1"]').waitFor();
  const resumed = await sandbox.slot(1);
  assert.deepEqual([resumed.x, resumed.y, resumed.zone], [before.x, before.y, before.zone]);
  assert.equal(sandbox.sessions.length, 2);
  await stick(phone, 1, 0, s => ossuaryAim(s.x, s.y, 1) !== null);
  const bounds = await phone.locator('#stage').boundingBox();
  await phone.touchscreen.tap(bounds.x + bounds.width * .75, bounds.y + bounds.height * .55);
  await waitFor(async () => (await state()).ossuaryLocks === 3, 'eastern lock shot');
  for (const page of [desktop, phone]) {
    await page.locator('[data-bridge="down"]').waitFor({ state: 'attached' });
    await page.getByText(/Bridge down.*north arch/).waitFor();
  }
  // Release at the center of the 128-unit bridge with room for in-flight steps.
  await walk(desktop, 'ArrowRight', 0, s => s.x >= 480);
  await walk(desktop, 'ArrowUp', 0, s => s.zone === ZONE_FORGE);
  await desktop.getByRole('img', { name: /Drowned Forge, tick/ }).waitFor();
  await desktop.locator('[data-enemy="shield"]').waitFor();
  await phone.getByLabel('seat 0, in the forge').waitFor({ state: 'attached' });
  // With the test crank paused, the shield holds its initial south-facing stance.
  await walk(desktop, 'ArrowUp', 0, s => s.y <= 272);
  for (let attempt = 0; attempt < 30 && !(await state()).forge.cleared; attempt++) {
    await desktop.keyboard.press('Space');
    await desktop.waitForTimeout(500);
  }
  assert((await state()).forge.cleared, 'a signed volley clears both Forge enemies');
  await desktop.getByRole('button', { name: /Glass Fletching/ }).click();
  await waitFor(async () => (await state()).forge.relics[0] === 1, 'signed glass relic');
  await walk(desktop, 'ArrowUp', 0, s => s.zone === ZONE_ARENA);
  await phone.getByLabel('seat 0, in the pit').waitFor({ state: 'attached' });
  await desktop.getByRole('img', { name: /Boss arena, tick/ }).waitFor();
  const end = await state();
  assert(end.fightAtTick > end.tick && end.fightAtTick <= end.tick + 30);
  const receipts = await Promise.all([0, 1].map(s => sandbox.transactions(s)));
  for (const actual of receipts) for (const tag of [5, 6, 7]) assert(actual.some(tx => tx.data[0] === tag));
  assert.deepEqual(sandbox.errors, []);
  console.log(JSON.stringify({ sha256: sandbox.sha256, mobileViewport: '390x844', rejoinedSeat: 1,
    bridge: 'open on both clients', desktopSignedReceipts: receipts[0].length, phoneSignedReceipts: receipts[1].length }));
} catch (error) {
  for (const page of browser?.contexts().flatMap(c => c.pages()) ?? []) {
    console.error(await page.evaluate(() => ({
      text: document.body.innerText.slice(-700),
      room: document.querySelector('#stage svg[role="img"]')?.getAttribute('aria-label'),
      floor: document.querySelector('[data-room="ossuary"]')?.getBBox?.().width,
    })));
  }
  console.error('Page errors', sandbox.errors);
  throw error;
} finally {
  clearInterval(heartbeat);
  await clockWrite;
  await browser?.close();
  await sandbox.close();
}
