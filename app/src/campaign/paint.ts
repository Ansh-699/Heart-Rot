import { BOSS_ATLAS, BOSS_PARTS } from '../render/boss.gen';
import { GATE, RELIC, WORLD, gateOpen, type Enemy, type Run } from './descent';

type Ctx = CanvasRenderingContext2D;
function load(url: string) { const img = new Image(); img.src = url; return img; }
const ranger = load('/dungeon/ranger.webp');
const heart = load(BOSS_ATLAS);

const sentinel = load('/dungeon/sentinel.webp');
const cantor = load('/dungeon/cantor.webp');
function ellipse(ctx: Ctx, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
}
function shadow(ctx: Ctx, x: number, y: number, radius: number) {
  ellipse(ctx, x, y, radius, radius * .29, '#12101999');
  ellipse(ctx, x, y - 1, radius * .67, radius * .17, '#10101bbb');
}

function priestOrGuard(ctx: Ctx, e: Enemy, t: number, reduced: boolean) {
  const priest = e.kind === 'cantor';
  const img = priest ? cantor : sentinel;
  if (!img.naturalWidth) return;
  const speed = priest ? 2.8 : 7;
  const bob = reduced ? 0 : Math.round(Math.sin(t * speed + e.y * .02) * (priest ? 2.5 : 1.1));
  ctx.save();
  ctx.translate(Math.round(e.x), Math.round(e.y + bob) - (priest ? 4 : 0));
  if (e.windup > 0) ctx.rotate(Math.sin(e.windup * 11) * .05);
  if (e.hit > 0) ctx.filter = 'brightness(2)';
  ctx.drawImage(img, -Math.round(img.naturalWidth / 2), 1 - img.naturalHeight);
  ctx.restore();
}
function creature(ctx: Ctx, e: Enemy, t: number, reduced: boolean) {
  shadow(ctx, e.x, e.y, e.kind === 'heart' ? 63 : 19);
  if (e.kind === 'heart') {
    if (!heart.naturalWidth) return;
    ctx.save(); ctx.translate(Math.round(e.x), Math.round(e.y));
    const breath = reduced ? 1 : 1 + Math.sin(t * 2.3) * .014;
    ctx.scale(.49, .49 * breath);
    if (e.hit > 0) ctx.filter = 'brightness(1.65)';
    for (const part of BOSS_PARTS) ctx.drawImage(heart, part.ax, part.ay, part.w, part.h, part.cx - 159, part.cy - 296, part.w, part.h);
    ctx.restore();
  } else priestOrGuard(ctx, e, t, reduced);
  if (e.kind !== 'heart' && e.hp < e.maxHp) {
    ctx.fillStyle = '#221820'; ctx.fillRect(Math.round(e.x) - 12, Math.round(e.y) - 72, 24, 4);
    ctx.fillStyle = '#efad83'; ctx.fillRect(Math.round(e.x) - 11, Math.round(e.y) - 71, Math.ceil(22 * e.hp / e.maxHp), 2);
  }
}
function player(ctx: Ctx, s: Run, t: number, reduced: boolean) {
  const x = Math.round(s.hero.x), y = Math.round(s.hero.y);
  shadow(ctx, x, y, 19);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#9be0d2a8';
  ctx.beginPath(); ctx.ellipse(x, y, 20, 6, 0, 0, Math.PI * 2); ctx.stroke();
  if (!ranger.naturalWidth) return;
  const side = Math.abs(s.facing.x) >= .58;
  const row = side ? 1 : s.facing.y < 0 ? 0 : 2;
  const col = s.draw > .21 ? 2 : s.moving && Math.floor(t * 9) % 2 ? 1 : 0;
  ctx.save(); ctx.translate(x, y); ctx.scale(side && s.facing.x < 0 ? -1 : 1, 1);
  if (s.phase === 'fallen') ctx.rotate(-Math.PI * .43);
  if (s.invulnerable > 0 && (reduced || Math.floor(t * 12) % 2 === 0)) ctx.filter = 'brightness(1.7)';
  ctx.drawImage(ranger, col * 64, row * 64, 64, 64, -32, -61, 64, 64);
  ctx.restore();
}
function beacon(ctx: Ctx, x: number, y: number, color: string, t: number, seal: boolean) {
  const bob = Math.round(Math.sin(t * 3) * 2);
  ctx.save(); ctx.translate(x, y);
  ellipse(ctx, 0, 0, 24, 7, '#131a2099');
  ctx.strokeStyle = color; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.ellipse(0, 0, 22, 6, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.translate(0, bob - 16);
  ctx.fillStyle = '#283e38'; ctx.fillRect(-5, -8, 10, 15);
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
  ctx.moveTo(0, -11); ctx.lineTo(7, -3); ctx.lineTo(0, 6); ctx.lineTo(-7, -3); ctx.closePath(); ctx.stroke();
  ctx.fillStyle = seal ? '#ffdd98' : '#c6fff0'; ctx.fillRect(-2, -5, 4, 4);
  ctx.restore();
}
function warnings(ctx: Ctx, s: Run) {
  for (const e of s.enemies) {
    if (e.windup <= 0) continue;
    const slam = e.kind === 'heart' && e.strikes % 2 === 0;
    if (slam || e.kind === 'sentinel') {
      const p = slam ? e.target : e;
      const radius = slam ? 62 : 40;
      const ry = slam ? radius : radius * .8;
      ellipse(ctx, p.x, p.y, radius, ry, '#ef70512a');
      ctx.strokeStyle = '#ff9472'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.ellipse(p.x, p.y, radius, ry, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    } else {
      ctx.strokeStyle = '#ef8a7659'; ctx.setLineDash([6, 6]); ctx.beginPath();
      ctx.moveTo(e.x, e.y - 14); ctx.lineTo(e.target.x, e.target.y - 14); ctx.stroke(); ctx.setLineDash([]);
    }
  }
}

export function paint(ctx: Ctx, s: Run, t: number, reduced: boolean) {
  ctx.clearRect(0, 0, WORLD.width, WORLD.height);
  ctx.imageSmoothingEnabled = false;
  const at = reduced ? 0 : t;
  for (let i = 0; i < 18; i++) {
    const x = (i * 149 + Math.sin(i + at * .34) * 9 + 19) % WORLD.width;
    const y = 172 + ((i * 53 - (at * (3 + i % 3) % 295) + 295) % 295);
    ctx.fillStyle = i % 3 === 0 ? '#e9cd969c' : '#f3e8c957';
    ctx.fillRect(Math.round(x), Math.round(y), i % 3 === 0 ? 2 : 1, 2);
  }
  if (gateOpen(s) && s.floor < 2) beacon(ctx, GATE.x, GATE.y, '#8de5c5', at, false);
  if (s.floor === 1 && !s.relic) beacon(ctx, RELIC.x, RELIC.y, '#f5d18b', at, true);
  warnings(ctx, s);
  const actors = [...s.enemies, { ...s.hero, kind: 'hero' as const }].sort((a,b) => a.y - b.y);
  for (const actor of actors) {
    // Scale around the ground contact point so depth never slides the feet.
    const scale = .89 + (actor.y - WORLD.top) / (WORLD.bottom - WORLD.top) * .18;
    ctx.save(); ctx.translate(actor.x, actor.y); ctx.scale(scale, scale); ctx.translate(-actor.x, -actor.y);
    if (actor.kind !== 'hero') creature(ctx, actor, at, reduced);
    else player(ctx, s, at, reduced);
    ctx.restore();
  }
  for (const b of s.bolts) {
    ctx.save(); ctx.translate(Math.round(b.x), Math.round(b.y) - 17); ctx.rotate(Math.atan2(b.vy, b.vx));
    if (b.hostile) {
      ctx.fillStyle = '#a04667'; ctx.fillRect(-15, -2, 17, 4);
      ctx.fillStyle = '#ffc09e'; ctx.fillRect(-5, -3, 7, 6); ctx.fillStyle = '#fff1c9'; ctx.fillRect(-1, -1, 3, 2);
    } else {
      ctx.fillStyle = '#68422e'; ctx.fillRect(-23, 0, 22, 2); ctx.fillStyle = '#f7d187'; ctx.fillRect(-22, -1, 23, 1);
      ctx.fillStyle = '#c0f0e2'; ctx.fillRect(0, -2, 4, 3); ctx.fillRect(-22, -2, 4, 4);
    }
    ctx.restore();
  }
  for (const p of s.sparks) { ctx.fillStyle = p.color; ctx.fillRect(Math.round(p.x), Math.round(p.y), 2, 2); }
}
