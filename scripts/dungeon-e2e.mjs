// With Chrome installed and the app or Vite preview running:
// mkdir -p /tmp/heartrot-browser-tests
// pnpm --dir /tmp/heartrot-browser-tests add playwright
// PW_HOME=/tmp/heartrot-browser-tests node scripts/dungeon-e2e.mjs http://127.0.0.1:5173
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { launchQuiet } from './spike/launch.mjs';

const require = createRequire(process.env.PW_HOME ? resolve(process.env.PW_HOME, 'package.json') : import.meta.url);
const { chromium } = require('playwright');
const url = process.argv[2] ?? 'http://127.0.0.1:5173';
const browser = await launchQuiet(chromium);
const errors = [];
const button = (page, name) => page.getByRole('button', { name });
const enter = (page) => button(page, /enter dungeon|continue descent/i).click();
const charge = (page) => page.getByRole('meter', { name: 'Heartburst charge' });

async function checkCanvas(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.dc-field canvas');
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio, 2560 / Math.max(rect.width, rect.height), 1440 / Math.min(rect.width, rect.height));
    return Math.abs(canvas.width - rect.width * scale) <= 2 && Math.abs(canvas.height - rect.height * scale) <= 2;
  });
}

async function waitForCharge(page, full) {
  await page.locator(`button[aria-label="Heartburst"][data-ready="${full}"]`).waitFor();
  const value = await charge(page).evaluate((el) => el.value);
  assert.ok(full ? value === 100 : value < 100, 'meter matches Heartburst availability');
}

async function open(options, timed = false) {
  const page = await browser.newPage(options);
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(15_000);
  if (timed) await page.clock.install();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}

try {
  const desktop = await open({ viewport: { width: 1440, height: 900 } }, true);
  await button(desktop, /explore heart vault/i).click();
  const guide = desktop.getByRole('dialog');
  await guide.getByRole('heading', { name: 'Heart Vault' }).waitFor();
  await guide.getByRole('button', { name: 'Controls' }).click();
  await guide.getByText('Fire bow', { exact: true }).waitFor();
  await desktop.keyboard.press('Escape');
  await guide.waitFor({ state: 'hidden' });
  await enter(desktop);
  await desktop.getByRole('heading', { name: /Ossuary/i }).waitFor();
  await checkCanvas(desktop);
  // Resizing reallocates the backing store, including when it crosses the QHD ceiling.
  await desktop.setViewportSize({ width: 2800, height: 1600 });
  await checkCanvas(desktop);
  await desktop.setViewportSize({ width: 1440, height: 900 });
  await checkCanvas(desktop);
  await button(desktop, /pause expedition/i).click();
  await button(desktop, /resume/i).click();

  // Clear the first floor, walk to its gate, earn an upgrade, and reload the earned checkpoint.
  await desktop.keyboard.down('Space');
  await waitForCharge(desktop, true);
  await desktop.keyboard.press('q');
  await desktop.getByText('Unleashed', { exact: true }).waitFor();
  await waitForCharge(desktop, false);
  await desktop.keyboard.down('ArrowUp');
  await button(desktop, /descend$/i).waitFor({ timeout: 25_000 });
  await desktop.keyboard.up('Space');
  await desktop.keyboard.up('ArrowUp');
  await desktop.keyboard.press('e');
  await button(desktop, /fletching/i).click();
  await desktop.getByRole('heading', { name: /Drowned Chapel/i }).waitFor();
  await desktop.reload({ waitUntil: 'domcontentloaded' });
  await enter(desktop);
  await desktop.getByRole('heading', { name: /Drowned Chapel/i }).waitFor();

  // Walk freely, recover from defeat at the current floor, then release the eastern seal.
  await desktop.waitForFunction(() => document.querySelector('.dc-painting')?.naturalWidth);
  await desktop.keyboard.press('Shift');
  await desktop.clock.runFor(24_000);
  await button(desktop, 'Retry this floor').click();
  await desktop.keyboard.down('Space');
  await desktop.getByText(/take the seal from the eastern altar/i).waitFor();
  await desktop.keyboard.up('Space');
  await desktop.keyboard.down('ArrowUp');
  await desktop.clock.runFor(600);
  await desktop.keyboard.up('ArrowUp');
  await desktop.keyboard.down('ArrowRight');
  await button(desktop, /take the chapel seal$/i).waitFor();
  await desktop.keyboard.up('ArrowRight');
  await desktop.keyboard.press('e');
  await desktop.getByText(/descend through the north gate/i).waitFor();
  await desktop.keyboard.down('ArrowUp');
  await desktop.clock.runFor(1_400);
  await desktop.keyboard.up('ArrowUp');
  await desktop.keyboard.down('ArrowLeft');
  await button(desktop, /descend$/i).waitFor();
  await desktop.keyboard.up('ArrowLeft');
  await button(desktop, /descend$/i).click();
  await button(desktop, /resonance/i).click();
  await desktop.getByRole('heading', { name: /Heart Vault/i }).waitFor();
  const chargeValue = () => charge(desktop).evaluate((el) => Number(el.getAttribute('aria-valuenow') ?? el.value));
  assert.equal(await chargeValue(), 50, 'Resonance grants half a charge at the new floor');
  // Step into the first slam's timing window, then verify the perfect dodge awards charge.
  await desktop.waitForFunction(() => document.querySelector('.dc-painting')?.naturalWidth);
  await desktop.clock.pauseAt(new Date(await desktop.evaluate(() => Date.now() + 500)));
  await desktop.keyboard.press('e');
  await desktop.clock.runFor(1_470);
  await desktop.keyboard.press('Shift');
  await desktop.clock.runFor(160);
  await desktop.getByText('Perfect dodge', { exact: true }).waitFor();
  assert.equal(await chargeValue(), 82, 'perfect dodge awards 32 charge');
  await desktop.clock.resume();
  const victory = desktop.getByRole('heading', { name: /the heart is still/i });
  await desktop.keyboard.down('Space');
  for (let pass = 0; pass < 18 && !(await victory.isVisible()); pass++) {
    const direction = pass % 2 === 0 ? 'ArrowLeft' : 'ArrowRight';
    await desktop.keyboard.down(direction);
    await desktop.keyboard.press('Shift');
    await desktop.clock.runFor(pass === 0 ? 700 : 1_350);
    await desktop.keyboard.up(direction);
  }
  await victory.waitFor();
  await desktop.keyboard.up('Space');
  await button(desktop, /return to title/i).click();
  await button(desktop, 'Enter dungeon').waitFor();
  await desktop.close();

  const mobile = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'title overflows phone');
  await enter(mobile);
  await mobile.getByRole('heading', { name: /Ossuary/i }).waitFor();
  await checkCanvas(mobile);
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'playfield overflows phone');
  await button(mobile, /pause expedition/i).tap();
  await button(mobile, /resume/i).tap();
  await button(mobile, 'Dodge').tap();
  await mobile.waitForFunction(() => document.querySelector('[aria-label="Dodge"]').disabled);
  const fire = await button(mobile, 'Fire arrow').boundingBox();
  assert(fire, 'touch fire control is off screen');
  const cdp = await mobile.context().newCDPSession(mobile);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: fire.x + fire.width / 2, y: fire.y + fire.height / 2 }],
  });
  await mobile.getByText(/Sentinels remaining · [12]/).waitFor();
  await waitForCharge(mobile, true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await button(mobile, 'Heartburst').tap();
  await mobile.getByText('Unleashed', { exact: true }).waitFor();
  await waitForCharge(mobile, false);
  await mobile.close();

  // Exercise the real guest key/signature and join UI, with deterministic API replies.
  const raid = await open({ viewport: { width: 975, height: 720 } });
  let malformed = false;
  await raid.route('**/api/leaderboard*', (route) => route.fulfill({ json: malformed ? {} : {
    total: 1, rows: [{ rank: 1, raider: 'Test Knight', damage: 42, outcome: 1, survived: true, incarnation: 1, arenaId: '1' }],
  } }));
  const claims = [];
  await raid.route('**/api/session/init', (route) => {
    claims.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { error: 'arena_full' } });
  });
  await raid.getByRole('link', { name: /co-op raid/i }).click();
  await button(raid, /leaderboard/i).click();
  await raid.getByRole('cell', { name: 'Test Knight' }).waitFor();
  await button(raid, /^back$/i).click();
  malformed = true;
  await button(raid, /leaderboard/i).click();
  await raid.getByText(/leaderboard did not answer/i).waitFor();
  await button(raid, /^back$/i).click();
  await button(raid, /play as guest/i).click();
  await raid.getByText(/all 20 seats are taken/i).waitFor();
  await Promise.all([
    raid.waitForResponse((response) => response.url().endsWith('/api/session/init')),
    button(raid, /try again/i).click(),
  ]);
  await raid.getByText(/all 20 seats are taken/i).waitFor();
  assert.equal(claims.length, 2, 'retry submitted one fresh seat request');
  assert(claims.every((c) => c.sessionPubkey && c.guest), 'missing signed guest claim');
  assert.deepEqual(errors, []);
  console.log('Passed keyboard and touch Heartburst, perfect dodge, QHD resizing, three-floor campaign, checkpoint, victory, leaderboard and co-op retry.');
} finally {
  await browser.close();
}
