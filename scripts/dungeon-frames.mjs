// Use the same Chrome / PW_HOME setup as dungeon-e2e.mjs. Repeat on each build.
// node scripts/dungeon-frames.mjs http://127.0.0.1:8787
// DISPLAY=:0 HEADED=1 node scripts/dungeon-frames.mjs http://127.0.0.1:8787
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { launchQuiet } from './spike/launch.mjs';

const require = createRequire(process.env.PW_HOME ? resolve(process.env.PW_HOME, 'package.json') : import.meta.url);
const { chromium } = require('playwright');
const url = new URL(process.argv[2] || 'http://127.0.0.1:8787');
url.searchParams.set('mode', 'solo');
const headed = process.env.HEADED === '1';
const browser = await launchQuiet(chromium, { headless: !headed, args: headed ? ['--ozone-platform=x11'] : [] });
const percentile = (xs, q) => xs[Math.ceil(xs.length * q) - 1];
const round = (n) => Math.round(n * 100) / 100;
function intervals(ms) {
  return new Promise((resolve) => {
    let start = 0, last = 0;
    let wasCasting = false, casts = 0;
    let hidden = document.hidden, blurred = false;
    const frames = [];
    const burstState = document.querySelector('.dc-burst-state');
    const onVisibility = () => { hidden ||= document.hidden; };
    const onBlur = () => { blurred = true; };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    function sample() {
      const now = performance.now();
      if (last) frames.push(now - last);
      else start = now;
      last = now;
      const casting = burstState?.textContent === 'Unleashed';
      if (casting && !wasCasting) casts++;
      wasCasting = casting;
      if (now - start < ms) requestAnimationFrame(sample);
      else {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('blur', onBlur);
        resolve({ frames, casts, hidden, blurred, duration: now - start });
      }
    }
    requestAnimationFrame(sample);
  });
}

try {
  const session = await browser.newBrowserCDPSession();
  const { gpu } = await session.send('SystemInfo.getInfo');
  console.log(JSON.stringify({ chrome: browser.version(), mode: headed ? 'offscreen X11' : 'headless',
    renderer: gpu.auxAttributes.glRenderer, canvasAcceleration: gpu.featureStatus['2d_canvas'] }));
  for (const [width, height, dpr] of [[1440, 900, 1], [2560, 1440, 1], [390, 844, 2]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr, hasTouch: width < 500 });
    await page.addInitScript(() => localStorage.setItem('heartrot.descent.gifts.v1', '["vitality","vitality"]'));
    await page.goto(url.href, { waitUntil: 'load' });
    const health = page.getByRole('meter', { name: 'Boss health' });
    await health.waitFor();
    await page.waitForFunction(() => document.querySelector('.dc-painting')?.naturalWidth > 0);
    const startHp = Number(await health.getAttribute('value'));
    const backing = () => page.locator('.dc-field canvas').evaluate((c) => [c.width, c.height]);
    const initialCanvas = await backing();
    const idle = (await page.evaluate(intervals, 900)).frames.sort((a,b) => a-b);
    const nominal = percentile(idle, .5);
    await page.keyboard.down('Space');
    const measurement = page.evaluate(intervals, 6000);
    for (const direction of ['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown']) {
      await page.keyboard.down(direction);
      await page.keyboard.press('Shift');
      await page.keyboard.press('q');
      await page.waitForTimeout(1500);
      await page.keyboard.up(direction);
    }
    await page.keyboard.up('Space');
    const { frames, casts, hidden, blurred, duration } = await measurement;
    let tailMs = 0, tailCount = 0;
    for (let n = frames.length - 1; n >= 0 && tailMs < 2000; n--) {
      tailMs += frames[n];
      tailCount++;
    }
    frames.sort((a,b) => a-b);
    const hp = Number(await health.getAttribute('value'));
    const canvas = await backing();
    const hasHeartburst = await page.getByRole('button', { name: 'Heartburst', exact: true }).count() > 0;
    console.log(JSON.stringify({ viewport: [width,height], dpr, initialCanvas, canvas, frames: frames.length,
      fps: round(frames.length * 1000 / duration), lastTwoSecondsFps: round(tailCount * 1000 / tailMs),
      heartbursts: casts, bossHp: [startHp,hp], hidden, blurred, worstFrameMs: round(frames.at(-1)),
      idleMedianMs: round(nominal), frameP50Ms: round(percentile(frames,.5)), frameP95Ms: round(percentile(frames,.95)),
      slowThresholdMs: round(nominal*1.5), slowPct: round(frames.filter(x=>x>nominal*1.5).length*100/frames.length),
      over25msPct: round(frames.filter(x=>x>25).length*100/frames.length) }));
    assert(!hidden && !blurred, 'invalid sample: the page lost visibility or focus during combat');
    assert(hp < startHp && hp > 0, 'invalid sample: live boss combat must deal damage throughout the run');
    assert(!hasHeartburst || casts > 0, 'invalid sample: this build supports Heartburst but the cast did not render');
    await page.close();
  }
} finally {
  await browser.close();
}
