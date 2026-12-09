// Pair with boss-gear-validator.mjs. This check exercises presentation under shared account snapshots.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { enterWestGate, joinGuest, openBrowser, startSandbox } from './raid-sandbox.mjs';

const { ARENA, BULLET, ENRAGE_TICKS } = await import('@heartrot/client');
const url = process.argv[2] || 'http://127.0.0.1:5173';
const captures = process.argv[3];
if (captures) await mkdir(captures, { recursive: true });
const sandbox = await startSandbox();
const browser = await openBrowser();
try {
  const pages = [await browser.newPage({viewport:{width:1280,height:800}}),
    await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,isMobile:true})];
  const errors = [];
  for (const [seat,page] of pages.entries()) {
    page.on('pageerror',e=>errors.push(e.message));
    await joinGuest(page,url,sandbox,seat);
    await enterWestGate(page,sandbox,seat);
  }
  await pages[1].emulateMedia({reducedMotion:'reduce'});
  const {edit,arena} = sandbox.fixture, o = ARENA.offsets, base = 1000;
  async function frame(t, update = () => {}) {
    await edit(arena,b=>{
      const byte=(i,value)=>{b[o.bullets+i*BULLET.size+7]=value;};
      const word=(i,value,n=4)=>{for(let j=0;j<n;j++) byte(i+j,value>>>8*j);};
      b[o.raid_combat_version]=3;b[o.difficulty]=2;b.writeUInt32LE(base+t,o.tick);
      b.writeUInt32LE(base+ENRAGE_TICKS,o.enrage_at_tick);
      word(0,480,2);word(2,360,2);byte(4,3);
      update(byte, word);
    });
    await Promise.all(pages.map(p=>p.getByRole('img',{name:new RegExp('Boss arena, tick '+(base+t)+',')}).waitFor()));
  }
  async function capture(label) {
    if(captures) for(const [i,p] of pages.entries()) await p.screenshot({path:resolve(captures,label+'-'+i+'.png')});
  }
  await frame(50);
  for(const p of pages) await p.locator('[data-saw-swing]').waitFor();
  await capture('wind-up');
  await frame(51);
  await frame(52,(byte,word)=>{word(5,base+52);byte(9,1);byte(10,1);byte(13,2);word(16,400,2);word(18,490,2);byte(38,1);});
  for(const p of pages) {
    await p.locator('[data-contact-cue="impact"]').waitFor();
    await p.locator('[data-contact-cue="dodge"]').waitFor();
  }
  await capture('hit-and-dodge');
  await frame(131);
  await frame(132,(byte,word)=>{word(5,base+132);byte(9,2);byte(10,0);byte(13,0);byte(38,0);});
  for(const p of pages) await p.locator('[data-hook-travel]').waitFor();
  await capture('miss');
  await frame(291);
  await frame(292,(byte,word)=>{word(5,base+292);byte(9,4);byte(4,2);byte(37,1);word(33,440);});
  for(const p of pages) await p.locator('[data-weapon-contact="4"] [data-hook-travel]').waitFor();
  await capture('pillar');
  await frame(441,(byte)=>byte(37,0));
  for(const p of pages) assert.equal(await p.locator('[data-attack="harpoon"]').count(),0);
  await frame(528,(byte,word)=>{word(0,0,2);word(25,base+528);});
  for(const p of pages) {
    await p.locator('[data-saw-counter]').waitFor();
    assert.equal(await p.locator('[data-saw-swing]').count(),0);
  }
  await capture('interrupt');
  assert.deepEqual(errors,[]);
  console.log('Two clients matched the strike, dodge, miss, interrupted wind-up and jam. Portrait reduced motion passed.');
} finally { await browser.close(); await sandbox.close(); }
