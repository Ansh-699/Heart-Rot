// Use the Chrome / offline SBF setup in dungeon-e2e.mjs. HEADED=1 measures off-screen X11.
// PW_HOME=/path/to/playwright-install node scripts/dungeon-frames.mjs http://127.0.0.1:5173
import assert from 'node:assert/strict';
import { enterWestGate, joinGuest, openBrowser, startSandbox, waitFor } from './raid-sandbox.mjs';

const url = process.argv[2] || 'http://127.0.0.1:5173';
const percentile = (values, fraction) => values[Math.ceil(values.length * fraction) - 1];
const round = n => Math.round(n * 100) / 100;
function sample(ms) {
  return new Promise((resolve) => {
    let start, previous, hidden = document.hidden, blurred = false;
    const frames = [];
    const onVisibility = () => { hidden ||= document.hidden; };
    const onBlur = () => { blurred = true; };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    function frame() {
      const now = performance.now();
      if (previous === undefined) start = now;
      else frames.push(now - previous);
      previous = now;
      if (now - start < ms) requestAnimationFrame(frame);
      else {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('blur', onBlur);
        resolve({ frames, hidden, blurred, duration: now - start });
      }
    }
    requestAnimationFrame(frame);
  });
}

const browser = await openBrowser();
try {
  const session = await browser.newBrowserCDPSession();
  const { gpu } = await session.send('SystemInfo.getInfo');
  console.log(JSON.stringify({ chrome: browser.version(), mode: process.env.HEADED === '1' ? 'offscreen X11' : 'headless',
    renderer: gpu.auxAttributes.glRenderer, raster: gpu.featureStatus.rasterization }));
  for (const [width, height, dpr] of [[1440, 900, 1], [2560, 1440, 1], [3840, 2160, 1], [390, 844, 2]]) {
    const sandbox = await startSandbox({ partHp: 2000 });
    let page, peer;
    try {
      page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr, isMobile: width < 500, hasTouch: width < 500 });
      peer = await browser.newPage({ viewport: { width: 480, height: 720 } });
      await joinGuest(peer, url, sandbox, 0);
      await enterWestGate(peer, sandbox, 0);
      await joinGuest(page, url, sandbox, 1);
      await enterWestGate(page, sandbox, 1);
      await page.getByLabel('seat 0, in the pit').waitFor({ state: 'attached' });
      // Leave the second archer standing in the pit. Its render loop must not consume
      // GPU time in a single-device measurement. This fixture has no idle seat sweeper.
      await peer.close();
      peer = null;
      const body = page.getByRole('img', { name: /^Boss arena, tick/ });
      const scene = await body.boundingBox();
      assert(scene && scene.width > 0 && scene.height > 0);
      const charge = page.getByRole('meter', { name: 'Heartburst charge' });
      for (let n = 0; n < 12 && await charge.evaluate(el => el.value) < 100; n++) {
        const tick = await sandbox.advanceTicks(9);
        await page.getByRole('img', { name: new RegExp('Boss arena, tick ' + tick + ',') }).waitFor();
        await page.keyboard.press('Space');
        await waitFor(async () => (await sandbox.slot(1)).lastShotTick === tick, 'combat warm-up shot');
      }
      assert.equal(await charge.evaluate(el => el.value), 100);
      const idle = await page.evaluate(sample, 900);
      const baseline = percentile(idle.frames.sort((a, b) => a - b), .5);
      const initial = await sandbox.slot(1);
      const measure = page.evaluate(sample, 6000);
      await page.keyboard.press('q');
      for (const direction of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
        await page.keyboard.down(direction);
        try {
          await page.keyboard.down('Space');
          if (direction === 'ArrowLeft') await page.keyboard.press('Shift');
          for (let n = 0; n < 9; n++) {
            await sandbox.advanceTicks(2);
            await page.waitForTimeout(145);
          }
        } finally {
          await page.keyboard.up('Space');
          await page.keyboard.up(direction);
        }
      }
      const { frames, hidden, blurred, duration } = await measure;
      const latest = await sandbox.slot(1);
      const txs = await sandbox.transactions(1);
      assert(latest.lastMoveSeq > initial.lastMoveSeq && latest.damageDealt > initial.damageDealt, 'combat sample lacks accepted movement or damage');
      assert(txs.some(tx => tx.data[0] === 18 && tx.data[2] === 1), 'combat sample lacks a confirmed Heartburst');
      assert(!hidden && !blurred, 'invalid sample: the page lost visibility or focus');
      assert.deepEqual(sandbox.errors, []);
      frames.sort((a, b) => a - b);
      console.log(JSON.stringify({ width, height, dpr, scene, frames: frames.length, fps: round(frames.length * 1000 / duration),
        idleMedianMs: round(baseline), frameP50Ms: round(percentile(frames, .5)), frameP95Ms: round(percentile(frames, .95)),
        worstMs: round(frames.at(-1)), over25msPct: round(frames.filter(ms => ms > 25).length * 100 / frames.length),
        confirmedDamage: latest.damageDealt - initial.damageDealt, acceptedMoveSequence: [initial.lastMoveSeq, latest.lastMoveSeq] }));
    } finally {
      await peer?.close();
      await page?.close();
      await sandbox.close();
    }
  }
} finally { await browser.close(); }
