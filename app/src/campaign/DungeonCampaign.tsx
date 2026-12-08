import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { isMuted, play, setMuted } from '../render/sfx';
import { advance, gateOpen, interaction, newRun, SUPER_MAX, WORLD, type Input, type Run } from './descent';
import { FLOORS, readCheckpoint, saveCheckpoint, type Gift } from './floors';
import { campaignArtReady, paint } from './paint';
import './campaign.css';

function objective(s: Run) {
  if (s.phase === 'won') return 'The Heart has fallen';
  if (s.enemies.length) return s.floor === 2 ? 'Break the Undying Heart' : `${s.floor === 0 ? 'Sentinels' : 'Wardens'} remaining · ${s.enemies.length}`;
  if (s.floor === 1 && !s.relic) return 'Take the seal from the eastern altar';
  return 'Descend through the north gate';
}
function hud(s: Run) {
  return { floor: s.floor, hp: s.hp, maxHp: s.maxHp, phase: s.phase, objective: objective(s),
    interaction: interaction(s), door: gateOpen(s), boss: s.floor === 2 ? s.enemies[0]?.hp ?? 0 : null,
    charge: s.charge, hasTargets: s.enemies.length > 0, combo: s.combo, perfect: s.perfectFlash > 0, casting: s.heartburst !== null,
    bossMax: s.floor === 2 ? s.enemies[0]?.maxHp ?? 1 : 1, dodgeReady: s.dodgeCooldown <= 0 };
}
const movement = new Map([['ArrowLeft', [-1,0]], ['KeyA', [-1,0]], ['ArrowRight', [1,0]], ['KeyD', [1,0]],
  ['ArrowUp', [0,-1]], ['KeyW', [0,-1]], ['ArrowDown', [0,1]], ['KeyS', [0,1]]]);
const empty = (): Input => ({ dx: 0, dy: 0, fire: false, dodge: false, use: false, super: false });

export function DungeonCampaign({ onExit }: { onExit: () => void }) {
  const [initial] = useState(() => newRun(readCheckpoint()));
  const run = useRef(initial);
  const [view, setView] = useState(() => hud(initial));
  const [paused, setPaused] = useState(false);
  const [artAttempt, setArtAttempt] = useState(0);
  const [failedArt, setFailedArt] = useState(false);
  const [loadingArt, setLoadingArt] = useState(false);
  const artReady = useRef(-1);
  const [muted, setAudioMuted] = useState(isMuted);
  const pause = useRef(false);
  const keys = useRef(new Set<string>());
  const touch = useRef(empty());
  const stick = useRef<number | null>(null);
  const anyFire = useRef(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLImageElement>(null);
  const floor = FLOORS[view.floor]!;
  const modal = paused || ['gift', 'fallen', 'won'].includes(view.phase);

  function clearControls() {
    keys.current.clear(); touch.current = empty(); stick.current = null; anyFire.current = false;
  }
  function changePause(value: boolean) {
    clearControls(); pause.current = value; setPaused(value);
    if (!value) stage.current?.focus({ preventScroll: true });
  }
  function start(gifts: Gift[]) {
    clearControls(); run.current = newRun(gifts);
    setView(hud(run.current)); changePause(false);
  }
  function descend(gift: Gift) {
    const next = [...run.current.gifts, gift];
    saveCheckpoint(next); play('gate'); start(next);
  }
  function toggleSound() {
    const next = !isMuted(); setMuted(next); setAudioMuted(next);
    if (!next) play('chargeReady');
  }
  useEffect(() => {
    const plate = media.current;
    if (!plate) return;
    let live = true;
    artReady.current = -1;
    setFailedArt(false);
    // Fast cache hits enter immediately. On slower connections, explain why
    // the encounter is waiting before it starts consuming combat input.
    const notice = window.setTimeout(() => { if (live) setLoadingArt(true); }, 250);
    if (artAttempt && !plate.naturalWidth) plate.src = floor.art;
    void Promise.all([plate.decode(), campaignArtReady(view.floor)]).then(() => {
      if (live) artReady.current = view.floor;
    }).catch(() => { if (live) setFailedArt(true); }).finally(() => {
      window.clearTimeout(notice);
      if (live) setLoadingArt(false);
    });
    return () => { live = false; window.clearTimeout(notice); };
  }, [view.floor, floor.art, artAttempt]);
  useEffect(() => {
    if (modal) dialog.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    else stage.current?.focus({ preventScroll: true });
  }, [modal]);
  useEffect(() => {
    const surface = canvas.current;
    if (!surface || !scene.current || !box.current) return;
    const ctx = surface.getContext('2d');
    if (!ctx) return;
    const board = scene.current, field = box.current;
    let width = 1, height = 1, worldWidth = WORLD.width, density = 0;
    let rasterX = 1, rasterY = 1, dirty = true;
    const resize = () => {
      width = Math.max(1, field.clientWidth);
      height = Math.max(1, field.clientHeight);
      worldWidth = board.offsetWidth;
      density = window.devicePixelRatio || 1;
      // Only the visible playfield needs dynamic pixels. Keep the static painting
      // at its own resolution, even when a large display hits the QHD effects budget.
      const ratio = Math.min(density, 2560 / Math.max(width, height), 1440 / Math.min(width, height));
      const w = Math.max(1, Math.round(width * ratio));
      const h = Math.max(1, Math.round(height * ratio));
      if (surface.width !== w) surface.width = w;
      if (surface.height !== h) surface.height = h;
      rasterX = w / width; rasterY = h / height;
      dirty = true;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(field); observer.observe(board);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0, previous = 0, nextHudAt = 0, cameraX = NaN, cameraY = NaN;
    let shown = hud(run.current);
    const fields = Object.keys(shown) as (keyof typeof shown)[];
    const draw = (now: number) => {
      const frameMs = previous ? now - previous : 0;
      previous = now;
      const dt = Math.min(.05, Math.max(0, frameMs / 1000));
      if (density !== (window.devicePixelRatio || 1)) resize();
      const s = run.current;
      const phase = s.phase;
      let action = false;
      if (!pause.current && artReady.current === s.floor && !document.hidden) {
        const input = { ...touch.current, fire: keys.current.has('Space') || touch.current.fire || anyFire.current };
        for (const key of keys.current) {
          const vector = movement.get(key);
          if (vector) { input.dx += vector[0]!; input.dy += vector[1]!; }
        }
        const cues = advance(s, input, dt);
        for (const cue of cues) { play(cue); if (cue === 'win') saveCheckpoint([]); }
        action = cues.length > 0 || input.dodge || !!input.super || input.use;
        anyFire.current = false; touch.current.dodge = false; touch.current.use = false; touch.current.super = false;
      }
      const scale = worldWidth / WORLD.width, worldHeight = WORLD.height * scale;
      const feet = s.hero.y * scale, center = (height - worldHeight) / 2;
      const safe = Math.max(65 * scale - feet, Math.min(center, height - 16 * scale - feet));
      const y = Math.round(Math.min(0, Math.max(height - worldHeight, safe)) * rasterY) / rasterY;
      const x = Math.round(Math.max(width - worldWidth, Math.min(0, width / 2 - s.hero.x * scale)) * rasterX) / rasterX;
      if (x !== cameraX || y !== cameraY) {
        board.style.transform = `translate3d(${x}px,${y}px,0)`;
        cameraX = x; cameraY = y; dirty = true;
      }
      if (!document.hidden && (dirty || !pause.current)) {
        ctx.setTransform(rasterX * scale, 0, 0, rasterY * scale, rasterX * x, rasterY * y);
        paint(ctx, s, s.elapsed || now / 1000, reduced.matches);
        dirty = false;
      }
      // Render input and combat on every display frame. Publish HUD changes on
      // combat events, with a slower proximity check for walking up to a gate.
      if (action || phase !== s.phase || now >= nextHudAt) {
        nextHudAt = now + 50;
        const next = hud(s);
        if (fields.some((key) => next[key] !== shown[key])) { shown = next; setView(next); }
      }
      frame = requestAnimationFrame(draw);
    };
    const active = () => ['ready','play'].includes(run.current.phase);
    const down = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.code === 'Escape' && active()) {
        event.preventDefault(); if (!event.repeat) changePause(!pause.current); return;
      }
      if (pause.current || !active()) {
        if (event.key === 'Tab' && dialog.current) {
          const buttons = [...dialog.current.querySelectorAll<HTMLButtonElement>('button')];
          const first = buttons[0], last = buttons.at(-1);
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
        return;
      }
      // Preserve native keyboard activation when a player tabs to an actual button.
      if (event.code === 'Space' && document.activeElement instanceof HTMLButtonElement) return;
      if (!movement.has(event.code) && !['Space','ShiftLeft','ShiftRight','KeyE','KeyQ'].includes(event.code)) return;
      event.preventDefault(); keys.current.add(event.code);
      if (!event.repeat) {
        if (event.code === 'Space') anyFire.current = true;
        if (event.code.startsWith('Shift')) touch.current.dodge = true;
        if (event.code === 'KeyE') touch.current.use = true;
        if (event.code === 'KeyQ') touch.current.super = true;
      }
    };
    const up = (e: KeyboardEvent) => { keys.current.delete(e.code); };
    const blur = () => { clearControls(); if (run.current.phase === 'play') changePause(true); };
    const hidden = () => { if (document.hidden) blur(); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    window.addEventListener('blur', blur); document.addEventListener('visibilitychange', hidden);
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame); observer.disconnect();
      window.removeEventListener('keydown', down); window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur); document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  function aimStick(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerId !== stick.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * 2 - 1, y = (e.clientY - rect.top) / rect.height * 2 - 1;
    touch.current.dx = Math.abs(x) < .18 ? 0 : x; touch.current.dy = Math.abs(y) < .18 ? 0 : y;
  }
  const useGate = () => { touch.current.use = true; stage.current?.focus({ preventScroll: true }); };
  const direction = view.floor === 1 && !view.door ? 'Seek the altar east of the mosaic.' : 'The gate is in the north wall.';

  return (
    <main className="dc-game" ref={stage} tabIndex={-1} aria-label="Dungeon expedition"
      style={{ '--dc-accent': floor.hue } as CSSProperties}>
      <header className="dc-bar">
        <div className="dc-location">
          <span className="dc-emblem" aria-hidden="true"><img src="/favicon-32.png" width="26" height="26" alt=""/></span>
          <div><small>THE DESCENT <span>/</span> FLOOR {floor.numeral}</small><h1>{floor.name}</h1></div>
        </div>
        <ol className="dc-track" aria-label="Dungeon floors">
          {FLOORS.map((f, i) => <li key={f.name} aria-current={i === view.floor ? 'step' : undefined}
            className={i <= view.floor ? 'dc-reached' : ''} title={f.name}>{f.numeral}</li>)}
        </ol>
        <div className="dc-tools">
          <button className="dc-tool dc-sound" aria-label={muted ? 'Enable sound' : 'Mute sound'} aria-pressed={!muted} onClick={toggleSound}>
            <span aria-hidden="true">{muted ? '♫̸' : '♫'}</span>
          </button>
          <button className="dc-tool" aria-label="Pause expedition" disabled={modal} onClick={() => changePause(true)}>
            <span aria-hidden="true">Ⅱ</span>
          </button>
        </div>
      </header>
      <div className="dc-field" ref={box} data-floor={view.floor + 1}>
        <div className="dc-scene" ref={scene}>
          <img key={floor.art} ref={media} className="dc-painting" src={floor.art} alt="" draggable="false" />
          <i className="dc-light dc-light-a"/><i className="dc-light dc-light-b"/>
        </div>
        <canvas ref={canvas} className="dc-actors" aria-label={`${floor.name} battle map`}/>
        {loadingArt && !failedArt && <div className="dc-room-error" role="status">Entering {floor.name}…</div>}
        {failedArt && <div className="dc-room-error" role="alert">The chamber artwork could not load.
          <button className="dc-tool" onClick={() => setArtAttempt((n) => n + 1)}>Retry</button></div>}
        <div className="dc-quest" role="status" aria-live="polite">
          <i aria-hidden="true"/><div><small>OBJECTIVE</small><strong>{view.objective}</strong></div>
        </div>
        <div className="dc-combat-note" role="status" aria-live="polite">
          {view.perfect ? <b>Perfect dodge</b> : view.combo >= 3 ? <b>{view.combo} hit chain</b> : null}
        </div>
        {view.boss !== null && view.phase !== 'won' && <div className="dc-boss">
          <span>THE UNDYING HEART</span><meter aria-label="Boss health" min={0} max={view.bossMax} value={view.boss}/>
        </div>}
        {view.interaction && !modal && <button className="dc-interact" onClick={useGate}><kbd>E</kbd>{view.interaction}</button>}
      </div>
      <footer className="dc-footer">
        <div className="dc-health"><small>VITALITY</small><div>
          <meter aria-label="Health" min={0} max={view.maxHp} value={view.hp}/>
          <span>{view.hp}<b> / </b>{view.maxHp}</span>
        </div></div>
        <button className="dc-burst-slot" aria-label="Heartburst" data-ready={view.charge >= SUPER_MAX && view.hasTargets && !modal}
          disabled={view.charge < SUPER_MAX || !view.hasTargets || modal} title="Heartburst (Q) · Land arrows or time a perfect dodge to charge"
          onClick={() => { touch.current.super = true; stage.current?.focus({ preventScroll: true }); }}>
          <span className="dc-burst-rune" aria-hidden="true">✦</span>
          <span className="dc-burst-content">
            <span className="dc-burst-name">Heartburst <kbd>Q</kbd></span>
            <meter aria-label="Heartburst charge" min={0} max={SUPER_MAX} value={view.charge}/>
            <span className="dc-burst-state">{view.casting ? 'Unleashed' : view.charge >= SUPER_MAX ? 'Ready' : `${view.charge}%`}</span>
          </span>
        </button>
        <div className="dc-keys" aria-label="Expedition controls">
          <span><kbd>WASD</kbd> Move</span><span><kbd>SPACE</kbd> Fire</span>
          <span><kbd>SHIFT</kbd> Dodge</span><span><kbd>E</kbd> Interact</span>
        </div>
        <span className="dc-rank">ARCHER <b>LV. {view.floor + 1}</b><b>{1 + run.current.gifts.filter(g => g === 'fletching').length} ATK</b></span>
      </footer>
      <div className="dc-touch" aria-label="Touch controls" inert={modal}>
        <div className="dc-stick" role="group" aria-label="Movement pad" onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId); stick.current = e.pointerId; aimStick(e);
        }} onPointerMove={aimStick} onLostPointerCapture={(e) => {
          if (e.pointerId === stick.current) { stick.current = null; touch.current.dx = 0; touch.current.dy = 0; }
        }}><span>▲</span><span>◀</span><i/><span>▶</span><span>▼</span></div>
        <div className="dc-actions">
          <button className="dc-dodge" aria-label="Dodge" onClick={() => { touch.current.dodge = true; }} disabled={!view.dodgeReady}>Dodge</button>
          <button className="dc-fire" aria-label="Fire arrow" onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId); touch.current.fire = true; anyFire.current = true;
          }} onLostPointerCapture={() => { touch.current.fire = false; }}
          onClick={(e) => { if (e.detail === 0) anyFire.current = true; }}>Fire</button>
        </div>
      </div>
      {modal && <div className="dc-shade"><div ref={dialog} className="dc-dialog" role="dialog" aria-modal="true" aria-labelledby="dc-modal-title">
        <div className="dc-crest" aria-hidden="true">✧</div>
        <small>FLOOR {floor.numeral} <span>/</span> {floor.name.toUpperCase()}</small>
        <h2 id="dc-modal-title">{paused ? 'Expedition paused' : view.phase === 'gift' ? 'Choose a blessing' : view.phase === 'won' ? 'The Heart is still' : 'Your light went out'}</h2>
        <p>{paused ? `You return to the start of this floor if you leave. ${direction}` :
          view.phase === 'gift' ? `Your next level brings full vitality and one permanent gift for this descent.` :
          view.phase === 'won' ? 'The vault falls silent. You broke the curse beneath all three floors.' :
          'The dungeon keeps its dead. Your last floor checkpoint is waiting.'}</p>
        <div className="dc-menu">
          {paused ? <button onClick={() => changePause(false)}>Resume expedition</button> :
            view.phase === 'gift' ? <>
              <button onClick={() => descend('fletching')}><strong>Fletching</strong><span>+1 damage per arrow</span></button>
              <button onClick={() => descend('vitality')}><strong>Vitality</strong><span>+3 maximum health</span></button>
              <button onClick={() => descend('resonance')}><strong>Resonance</strong><span>+50 starting charge &amp; +3 Heartburst damage</span></button>
            </> : view.phase === 'won' ? <button onClick={() => start([])}>Begin a new descent</button> :
            <button onClick={() => start(run.current.gifts)}>Retry this floor</button>}
          <button className="dc-secondary" onClick={onExit}>Return to title</button>
        </div>
      </div></div>}
    </main>
  );
}
