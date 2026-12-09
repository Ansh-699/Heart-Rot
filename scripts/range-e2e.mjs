// Use the same local build and PW_HOME as dungeon-e2e.mjs. SCREENSHOT captures the range.
import assert from 'node:assert/strict';
import { joinGuest, openBrowser, startSandbox, waitFor } from './raid-sandbox.mjs';

const url = process.argv[2] || 'http://127.0.0.1:5173';
const { SIDE_ROOMS, ZONE_RANGE } = await import('@heartrot/client');
const { door } = SIDE_ROOMS.find(room => room.name === 'range');
const sandbox = await startSandbox();
let browser;
let heartbeatTimer;
let heartbeatPending = Promise.resolve();
let heartbeatError;

async function enterRange(page, seat) {
  await joinGuest(page, url, sandbox, seat);
  if (seat === 1) {
    // Both claims are committed. This fixture has an active raid and no scheduler.
    // Keep its arena clock live so the feed watchdog does not treat an ordinary
    // practice shot as the first snapshot after a connection loss.
    await sandbox.advanceTicks(1);
    heartbeatTimer = setInterval(() => {
      heartbeatPending = heartbeatPending.then(() => sandbox.advanceTicks(2)).catch(err => { heartbeatError = err; });
    }, 200);
  }
  // Aiming at the middle of the stair leaves room for the final movement acknowledgement.
  await waitFor(async () => {
    const { x } = await sandbox.slot(seat);
    if (x >= door.minX + 16 && x <= door.maxX - 16) return true;
    await page.keyboard.press(x < door.minX + 16 ? 'ArrowRight' : 'ArrowLeft', { delay: 15 });
  }, 'line up with the range stair');
  await page.keyboard.down('ArrowDown');
  try { await waitFor(async () => (await sandbox.slot(seat)).zone === ZONE_RANGE, 'signed range entry'); }
  finally { await page.keyboard.up('ArrowDown'); }
  await page.getByRole('img', { name: 'A side room: the range' }).waitFor({ state: 'attached' });
}

try {
  browser = await openBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const peer = await browser.newPage({ viewport: { width: 800, height: 680 } });
  await enterRange(page, 0);
  await enterRange(peer, 1);

  const painting = page.locator('.secret-room > image').first();
  await waitFor(async () => (await painting.boundingBox())?.width > page.viewportSize().width * .9, 'range camera fills the desktop stage');
  const targetArt = page.locator('.range-dummy svg image').first();
  const dimensions = await targetArt.evaluate(async el => {
    const image = new Image();
    image.src = el.getAttribute('href');
    await image.decode();
    return [image.width, image.height];
  });
  assert.deepEqual(dimensions, [1070, 444]);

  const marks = p => p.locator('.secret-room .room-text.is-you');
  const health = await sandbox.bossState();
  const hero = await sandbox.slot(0);
  let release, held = false;
  const gate = new Promise(resolve => { release = resolve; });
  const holdShot = async route => {
    const request = route.request();
    if (request.method() === 'POST' && request.postDataJSON()?.method === 'sendTransaction') {
      held = true;
      await gate;
    }
    await route.fallback();
  };
  await page.route('http://127.0.0.1:**', holdShot);
  try {
    await page.keyboard.press('Space');
    await waitFor(() => held, 'signed practice shot in flight');
    await page.waitForTimeout(480); // long enough for the predicted tracer to reach a dummy
    assert.deepEqual(await marks(page).allTextContents(), []);
    assert.deepEqual(await marks(peer).allTextContents(), []);
  } finally { release(); }
  await page.unroute('http://127.0.0.1:**', holdShot);
  await waitFor(async () => (await sandbox.slot(0)).lastShotTick > hero.lastShotTick, 'accepted plain practice shot during the raid');
  for (const p of [page, peer]) await p.getByText('×1', { exact: true }).waitFor();

  const beforePeer = await sandbox.slot(1);
  await peer.keyboard.press('Space');
  await waitFor(async () => (await sandbox.slot(1)).lastShotTick > beforePeer.lastShotTick, 'second signed practice shot');
  for (const p of [page, peer]) await p.getByText('×2', { exact: true }).waitFor();
  const sequence = (await sandbox.slot(1)).lastMoveSeq;
  await peer.keyboard.press('ArrowDown', { delay: 75 });
  await waitFor(async () => (await sandbox.slot(1)).lastMoveSeq > sequence, 'roster update after practice');
  for (const p of [page, peer]) assert.deepEqual(await marks(p).allTextContents(), ['×2']);
  assert.deepEqual(await sandbox.bossState(), health);
  assert.equal((await sandbox.slot(0)).damageDealt, hero.damageDealt);
  for (const seat of [0, 1]) {
    const receipts = await sandbox.transactions(seat);
    assert(receipts.some(tx => tx.data[0] === 17), 'missing signed stair entry');
    assert(receipts.some(tx => tx.data[0] === 7 && tx.data[4] === 0), 'missing signed tap shot');
  }
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });
  assert.ifError(heartbeatError);
  assert.deepEqual(sandbox.errors, []);
  console.log('Two players entered the range during an active raid. Both saw one mark per accepted practice shot and unchanged boss health.');
} finally {
  clearInterval(heartbeatTimer);
  await heartbeatPending;
  await browser?.close();
  await sandbox.close();
}
