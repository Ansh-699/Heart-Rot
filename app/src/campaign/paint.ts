import { BOSS_ATLAS, BOSS_PARTS, EYES_PX } from '../render/boss.gen';
import { GATE, HEARTBURST_RADIUS, HEARTBURST_TIME, RELIC, WORLD, gateOpen, type Bolt, type Enemy, type Run } from './descent';

type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
const core = BOSS_PARTS.find(part => part.name === 'core')!;

const ranger = new Image(), sentinel = new Image(), cantor = new Image(), heart = new Image();
const sprites = new Map<HTMLImageElement, string>([
  [ranger, '/dungeon/ranger.webp'], [sentinel, '/dungeon/sentinel.webp'],
  [cantor, '/dungeon/cantor.webp'], [heart, BOSS_ATLAS],
]);

/** Decode precisely the current encounter before its simulation starts. Retry reloads a failed source. */
export async function campaignArtReady(floor: number): Promise<void> {
  const cast = floor === 0 ? [ranger, sentinel] : floor === 1 ? [ranger, sentinel, cantor] : [ranger, heart];
  await Promise.all(cast.map(img => {
    if (!img.src || (img.complete && !img.naturalWidth)) img.src = sprites.get(img)!;
    return img.decode();
  }));
}

function oval(ctx: Ctx, x: number, y: number, rx: number, ry: number) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
}

function pool(ctx: Ctx, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.fillStyle = color;
  oval(ctx, x, y, rx, ry);
  ctx.fill();
}

function ring(ctx: Ctx, x: number, y: number, rx: number, ry: number, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  oval(ctx, x, y, rx, ry);
  ctx.stroke();
}

function diamond(ctx: Ctx, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(x, y - h); ctx.lineTo(x + w, y);
  ctx.lineTo(x, y + h); ctx.lineTo(x - w, y); ctx.closePath(); ctx.fill();
}

function shadow(ctx: Ctx, x: number, y: number, r: number) {
  pool(ctx, x, y, r, r * .29, '#12101988');
  pool(ctx, x, y - 1, r * .7, r * .17, '#10101899');
}

const candles = [[66, 204], [70, 94], [280, 137], [674, 136], [885, 201], [890, 93]] as const;
function atmosphere(ctx: Ctx, floor: number, t: number) {
  ctx.save();
  if (floor === 0) {
    for (const [x, y] of candles) {
      const flicker = .5 + .5 * Math.sin(t * 5.4 + x);
      pool(ctx, x, y, 11 + flicker * 3, 12, '#ffa33212');
      for (let j = 0; j < 4; j++) {
        const rise = (t * (.4 + j * .06) + x * .09 + j * .26) % 1;
        ctx.globalAlpha = (1 - rise) * .8;
        ctx.fillStyle = j % 2 ? '#ffc56b' : '#ffe7a3';
        ctx.fillRect(x + Math.sin(x + j + rise * 5) * (1 + rise * 6), y - 6 - rise * 31, 1.4, 2.1);
      }
      ctx.globalAlpha = 1;
    }
  } else if (floor === 1) {
    for (let i = 0; i < 10; i++) {
      const ripple = (t * .46 + i * .319) % 1;
      const x = i % 2 ? 907 + (i % 3) * 3 : 43 + (i % 3) * 4;
      const y = 239 + Math.floor(i / 2) * 50;
      ctx.globalAlpha = (1 - ripple) * .62;
      ring(ctx, x, y, 1 + ripple * 16, 1 + ripple * 4, '#8df4ea', 1.2);
      ctx.fillStyle = '#bdfff4';
      ctx.fillRect(x + Math.sin(t + i) * 3, y - 3, 3, 1);
    }
  } else {
    const beat = Math.pow(.5 + .5 * Math.cos(t * 3.1), 5);
    const x = 481, y = 127;
    ctx.globalAlpha = .32 + beat * .58;
    pool(ctx, x, y, 14 + beat * 5, 15 + beat * 5, '#d6274223');
    diamond(ctx, x, y, 3 + beat, 5 + beat, '#ff8774');
    for (let i = 0; i < 10; i++) {
      const lift = (t * .25 + i * .137) % 1;
      const xx = 366 + i * 25 + Math.sin(i + lift * 7) * 6;
      ctx.globalAlpha = Math.sin(lift * Math.PI) * .8;
      diamond(ctx, xx, 208 - lift * 52, 1.2, 2.2, '#ff7b75');
    }
  }
  ctx.restore();
}

function beacon(ctx: Ctx, x: number, y: number, t: number, seal: boolean) {
  const color = seal ? '#f9cf7e' : '#8de5c5';
  const h = 18 + Math.sin(t * 3) * 2;
  shadow(ctx, x, y, 25);
  ring(ctx, x, y, 20, 6, color, 1.2);
  ctx.save(); ctx.globalAlpha = .34;
  ring(ctx, x, y, 25 + Math.sin(t * 3) * 2, 8, color, .9);
  ctx.restore();
  diamond(ctx, x, y - h, 9, 13, '#302f32');
  diamond(ctx, x, y - h, 7, 10, color);
  diamond(ctx, x, y - h, 4.3, 6.7, seal ? '#6a472c' : '#365e54');
  diamond(ctx, x, y - h, 1.8, 3, '#fff4cc');
}

function warnings(ctx: Ctx, s: Run, reduced: boolean) {
  ctx.save();
  for (const e of s.enemies) {
    if (e.windup <= 0) continue;
    const slam = e.kind === 'heart' && e.strikes % 2 === 0;
    const dx = e.target.x - e.x, dy = e.target.y - e.y, gap = Math.hypot(dx, dy) || 1;
    const armed = 1 - Math.min(1, e.windup / (e.kind === 'heart' ? .83 : .52));
    if (slam || e.kind === 'sentinel') {
      const lunge = Math.min(24, gap);
      const x = slam ? e.target.x : e.x + dx / gap * lunge;
      const y = slam ? e.target.y : e.y + dy / gap * lunge;
      const r = slam ? 62 : 37;
      pool(ctx, x, y, r, r, '#e5765425');
      ring(ctx, x, y, r, r, '#ffb18a', 1.5);
      if (!reduced) {
        const inner = r * (.15 + armed * .84);
        ring(ctx, x, y, inner, inner, '#ffccb18c', 1.4);
      }
      ctx.strokeStyle = '#fff1cf'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y);
      ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke();
    } else {
      const angle = Math.atan2(dy, dx);
      const spread = e.kind === 'heart' ? 1 : 0;
      ctx.setLineDash([6, 6]); ctx.lineDashOffset = reduced ? 0 : -armed * 13;
      ctx.strokeStyle = '#ffb396aa'; ctx.lineWidth = 1.3; ctx.beginPath();
      for (let i = -spread; i <= spread; i++) {
        const a = angle + i * .27;
        ctx.moveTo(e.x, e.y - 17);
        ctx.lineTo(e.x + Math.cos(a) * (gap + 42), e.y - 17 + Math.sin(a) * (gap + 42));
      }
      ctx.stroke(); ctx.setLineDash([]);
      diamond(ctx, e.target.x, e.target.y - 17, 3, 5, '#ffc6a5');
    }
  }
  ctx.restore();
}

function creature(ctx: Ctx, e: Enemy, s: Run, t: number, reduced: boolean) {
  if (e.kind === 'heart' && !heart.naturalWidth) return;
  shadow(ctx, e.x, e.y, e.kind === 'heart' ? 64 : 19);
  ctx.save(); ctx.translate(e.x, e.y);
  const armed = e.windup > 0 ? 1 - Math.min(1, e.windup / (e.kind === 'heart' ? .83 : .52)) : 0;
  const recoil = reduced ? 0 : Math.min(1, e.hit / .14);
  const away = s.hero.x < e.x ? 1 : -1;
  ctx.translate(away * recoil * 4, -recoil * 2);
  if (e.kind === 'heart') {
    const breath = reduced ? 0 : Math.sin(t * 2.3);
    ctx.scale(.49 * (1 + armed * .026), .49 * (1 + breath * .016 - armed * .05));
    for (const p of BOSS_PARTS) {
      const arm = p.name === 'mace' || p.name === 'claws';
      const lift = !reduced && arm ? -armed * 17 + Math.sin(t * 2.3 + p.ax) * 2 : 0;
      ctx.drawImage(heart, p.ax, p.ay, p.w, p.h, p.cx - 159, p.cy - 296 + lift, p.w, p.h);
    }
    for (const [x, y] of EYES_PX) pool(ctx, x - 159, y - 296, 2.5, 2, '#c7fff0');
    const x = core.cx + core.w / 2 - 159, y = core.cy + core.h / 2 - 296;
    ctx.globalAlpha = .28 + armed * .6 + (breath + 1) * .07;
    ring(ctx, x, y, 17 + armed * 5, 18 + armed * 5, '#63f8d2', 2.2);
    diamond(ctx, x, y, 3 + armed * 4, 5 + armed * 6, '#99ffe4');
  } else {
    const priest = e.kind === 'cantor', img = priest ? cantor : sentinel;
    const stride = !reduced && s.phase === 'play' ? Math.sin(t * (priest ? 2.7 : 7) + e.x * .01) : 0;
    const mirror = priest ? s.hero.x < e.x : s.hero.x > e.x;
    if (img.naturalWidth) {
      ctx.translate(0, priest ? -4 + stride * 2.7 : -Math.abs(stride) * 1.9);
      ctx.scale(mirror ? -1 : 1, 1);
      if (!reduced) ctx.rotate((priest ? 1 : -1) * armed * .13 + stride * .025 + recoil * .075);
      const width = img.naturalWidth * 64 / img.naturalHeight;
      ctx.drawImage(img, -width / 2, -63, width, 64);
      if (priest && e.windup > 0) {
        ring(ctx, width * .31, -57, 3 + armed * 5, 3 + armed * 5, '#9ff9e8', 1.4);
      }
    }
  }
  ctx.restore();
  if (e.hit > 0) {
    const yy = e.y - (e.kind === 'heart' ? 51 : 30), size = 3 + e.hit * 42;
    diamond(ctx, e.x, yy, size, 2, '#fff1c4');
    diamond(ctx, e.x, yy, 2, size, '#ffc178');
  }
  if (e.kind !== 'heart' && e.hp < e.maxHp) {
    ctx.fillStyle = '#221820'; ctx.fillRect(e.x - 12, e.y - 72, 24, 4);
    ctx.fillStyle = '#efad83'; ctx.fillRect(e.x - 11, e.y - 71, Math.ceil(22 * e.hp / e.maxHp), 2);
  }
}

function player(ctx: Ctx, s: Run, t: number, reduced: boolean) {
  const { x, y } = s.hero;
  shadow(ctx, x, y, 19);
  ring(ctx, x, y, 20, 6, s.perfectFlash > 0 ? '#fff0a9' : '#9be0d2ac', s.perfectFlash > 0 ? 2 : 1);
  if (!ranger.naturalWidth) return;
  const releasing = s.draw > .21 && s.phase !== 'fallen' && !s.dash;
  const facing = releasing ? s.aim : s.facing;
  const side = Math.abs(facing.x) >= .58;
  const row = side ? 1 : facing.y < 0 ? 0 : 2;
  const col = releasing ? 2 : s.moving && Math.floor(t * 9) % 2 ? 1 : 0;
  const cell = ranger.naturalWidth / 3;
  const dx = s.facing.x, dy = s.facing.y;
  ctx.save(); ctx.translate(x, y);
  if (s.dash > 0 && !reduced) {
    const travel = Math.min(48, (.18 - s.dash) * 330);
    for (let i = 3; i > 0; i--) {
      ctx.save(); ctx.globalAlpha = (4 - i) * .115;
      ctx.translate(-dx * travel * i / 3, -dy * travel * i / 3);
      ctx.scale(side && dx < 0 ? -1 : 1, 1);
      ctx.drawImage(ranger, cell, row * cell, cell, cell, -32, -61, 64, 64);
      ctx.restore();
    }
  }
  if (releasing && !reduced) {
    const kick = Math.max(0, (s.draw - .29) / .09) * 2.4;
    ctx.translate(-facing.x * kick, -facing.y * kick);
  }
  ctx.scale(side && facing.x < 0 ? -1 : 1, 1);
  if (s.phase === 'fallen') ctx.rotate(-Math.PI * .43);
  else if (s.dash > 0 && !reduced) ctx.rotate(side ? .16 : .07);
  if (s.invulnerable > .3 && !reduced) ctx.globalAlpha = .78 + Math.cos(s.invulnerable * 19) * .16;
  ctx.drawImage(ranger, col * cell, row * cell, cell, cell, -32, -61, 64, 64);
  ctx.restore();
  if (s.perfectFlash > 0) {
    const r = reduced ? 27 : 22 + (1 - s.perfectFlash / .65) * 19;
    ring(ctx, x, y, r, r * .34, '#ffe0a5ab', 1.5);
  }
}

function projectile(ctx: Ctx, b: Bolt, reduced: boolean) {
  ctx.save(); ctx.translate(b.x, b.y - 17); ctx.rotate(Math.atan2(b.vy, b.vx));
  if (b.hostile) {
    if (!reduced) { diamond(ctx, -13, 0, 14, 3, '#f17d6d65'); diamond(ctx, 0, 0, 8, 7, '#ff684e60'); }
    diamond(ctx, -4, 0, 9, 4, '#e77570'); diamond(ctx, 0, 0, 5, 3, '#ffe7ba');
  } else {
    if (!reduced) diamond(ctx, -19, 0, 18, 1.7, '#e8c38980');
    ctx.fillStyle = '#e3b672'; ctx.fillRect(-19, -.85, 20, 1.7);
    ctx.fillStyle = '#fff1bd'; ctx.fillRect(-19, -1.4, 15, .8);
    diamond(ctx, 1, 0, 4, 2.6, '#d2f1df');
    ctx.fillStyle = '#a7c8b8'; ctx.fillRect(-22, -2.6, 5, 1.7); ctx.fillRect(-23, 1.3, 5, 1.7);
  }
  ctx.restore();
}

function heartburst(ctx: Ctx, s: Run, reduced: boolean) {
  if (!s.heartburst) return;
  const { x, y, life } = s.heartburst;
  const remain = Math.max(0, Math.min(1, life / HEARTBURST_TIME)), progress = 1 - remain;
  const radius = reduced ? HEARTBURST_RADIUS : 14 + (HEARTBURST_RADIUS - 14) * (1 - remain * remain);
  ctx.save(); ctx.translate(x, y);
  ctx.globalAlpha = .35 + .55 * remain;
  ring(ctx, 0, 0, HEARTBURST_RADIUS, HEARTBURST_RADIUS, '#ffc99f', 1);
  if (!reduced) {
    pool(ctx, 0, 0, radius, radius, '#e9616a14');
    ring(ctx, 0, 0, radius, radius, '#ad435bea', 5.8);
    ring(ctx, 0, 0, radius, radius, '#ffe5ab', 1.8);
    ring(ctx, 0, 0, radius * .81, radius * .81, '#ffa2a78a', 1.1);
    for (let i = 0; i < 20; i++) {
      ctx.save(); ctx.rotate(i * TAU / 20);
      const tip = radius * (i % 2 ? 1 : .94);
      diamond(ctx, tip, 0, 5 + remain * 15, 1.8 + remain * 1.6, i % 2 ? '#ffdfb2' : '#ed8c91');
      ctx.restore();
    }
  }
  const crestY = reduced ? -55 : -53 - progress * 31;
  pool(ctx, 0, crestY, 14, 14, '#33212ed9');
  ring(ctx, 0, crestY, 14, 14, '#f3bc83', 1.2);
  ctx.fillStyle = '#ffd9ac';
  ctx.beginPath(); ctx.moveTo(0, crestY + 7); ctx.lineTo(-8, crestY - 1);
  ctx.lineTo(-8, crestY - 5); ctx.lineTo(-5, crestY - 8); ctx.lineTo(0, crestY - 4);
  ctx.lineTo(5, crestY - 8); ctx.lineTo(8, crestY - 5); ctx.lineTo(8, crestY - 1); ctx.closePath(); ctx.fill();
  ctx.restore();
}

export function paint(ctx: Ctx, s: Run, t: number, reduced: boolean) {
  // The caller's device-pixel transform also carries the camera offset.
  ctx.clearRect(0, 0, WORLD.width, WORLD.height);
  ctx.imageSmoothingEnabled = true;
  const at = reduced ? 0 : t;
  atmosphere(ctx, s.floor, at);
  if (gateOpen(s) && s.floor < 2) beacon(ctx, GATE.x, GATE.y, at, false);
  if (s.floor === 1 && !s.relic) beacon(ctx, RELIC.x, RELIC.y, at, true);
  warnings(ctx, s, reduced);
  heartburst(ctx, s, reduced);
  const actors = [...s.enemies, { ...s.hero, kind: 'hero' as const }].sort((a,b) => a.y - b.y);
  for (const actor of actors) {
    const scale = .89 + (actor.y - WORLD.top) / (WORLD.bottom - WORLD.top) * .18;
    ctx.save(); ctx.translate(actor.x, actor.y); ctx.scale(scale, scale); ctx.translate(-actor.x, -actor.y);
    if (actor.kind === 'hero') player(ctx, s, at, reduced);
    else creature(ctx, actor, s, at, reduced);
    ctx.restore();
  }
  for (const b of s.bolts) projectile(ctx, b, reduced);
  for (const p of s.sparks) {
    ctx.globalAlpha = Math.min(1, p.life * 4);
    if (reduced) {
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, 2, 2);
    } else {
      ctx.strokeStyle = p.color; ctx.lineWidth = p.life > .2 ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(p.x - p.dx * .032, p.y - p.dy * .032);
      ctx.lineTo(p.x, p.y); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}
