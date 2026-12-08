import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { isMuted, play, setMuted } from '../render/sfx';
import { advance, gateOpen, interaction, newRun, WORLD, type Input, type Run } from './descent';
import { FLOORS, readCheckpoint, saveCheckpoint, type Gift } from './floors';
import { paint } from './paint';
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
    bossMax: s.floor === 2 ? s.enemies[0]?.maxHp ?? 1 : 1, dodgeReady: s.dodgeCooldown <= 0 };
}
const movement = new Map([['ArrowLeft', [-1,0]], ['KeyA', [-1,0]], ['ArrowRight', [1,0]], ['KeyD', [1,0]],
  ['ArrowUp', [0,-1]], ['KeyW', [0,-1]], ['ArrowDown', [0,1]], ['KeyS', [0,1]]]);
const empty = (): Input => ({ dx: 0, dy: 0, fire: false, dodge: false, use: false });

export function DungeonCampaign({ onExit }: { onExit: () => void }) {
  const [initial] = useState(() => newRun(readCheckpoint()));
  const run = useRef(initial);
  const [view, setView] = useState(() => hud(initial));
  const [paused, setPaused] = useState(false);
  const [failedPlate, setFailedPlate] = useState(false);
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
  const lastHud = useRef('');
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
    clearControls(); setFailedPlate(false); run.current = newRun(gifts);
    setView(hud(run.current)); lastHud.current = ''; changePause(false);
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
    if (modal) dialog.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    else stage.current?.focus({ preventScroll: true });
  }, [modal]);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !scene.current || !box.current) return;
    const board = scene.current, field = box.current;
    let width = field.clientWidth, height = field.clientHeight, worldWidth = board.offsetWidth;
    const observer = new ResizeObserver(() => { width = field.clientWidth; height = field.clientHeight; worldWidth = board.offsetWidth; });
    observer.observe(field); observer.observe(board);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0, previous = 0;
    const draw = (now: number) => {
      const dt = Math.min(.05, Math.max(0, (now - previous) / 1000)); previous = now;
      const s = run.current;
      // The encounter starts after its plate decodes. A slow first visit cannot
      // cost health while the player is looking at an empty room.
      if (!pause.current && media.current?.naturalWidth && document.visibilityState !== 'hidden') {
        let dx = touch.current.dx, dy = touch.current.dy;
        for (const key of keys.current) {
          const vector = movement.get(key);
          if (vector) { dx += vector[0]!; dy += vector[1]!; }
        }
        const cues = advance(s, { dx, dy, fire: keys.current.has('Space') || touch.current.fire || anyFire.current,
          dodge: touch.current.dodge, use: touch.current.use }, dt);
        for (const cue of cues) { play(cue); if (cue === 'win') saveCheckpoint([]); }
        anyFire.current = false; touch.current.dodge = false; touch.current.use = false;
      }
      const offset = Math.max(width - worldWidth, Math.min(0, width / 2 - s.hero.x * worldWidth / WORLD.width));
      const scale = worldWidth / WORLD.width, worldHeight = WORLD.height * scale;
      const feet = s.hero.y * scale, center = (height - worldHeight) / 2;
      const safe = Math.max(65 * scale - feet, Math.min(center, height - 16 * scale - feet));
      const top = Math.min(0, Math.max(height - worldHeight, safe));
      board.style.transform = `translate3d(${Math.round(offset)}px,${Math.round(top)}px,0)`;
      paint(ctx, s, pause.current ? s.elapsed : s.elapsed || now / 1000, reduced.matches);
      const next = hud(s), key = JSON.stringify(next);
      if (key !== lastHud.current) { lastHud.current = key; setView(next); }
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
      if (!movement.has(event.code) && !['Space','ShiftLeft','ShiftRight','KeyE'].includes(event.code)) return;
      event.preventDefault(); keys.current.add(event.code);
      if (!event.repeat) {
        if (event.code === 'Space') anyFire.current = true;
        if (event.code.startsWith('Shift')) touch.current.dodge = true;
        if (event.code === 'KeyE') touch.current.use = true;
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
          <img ref={media} className="dc-painting" src={floor.art} alt="" draggable="false" onError={() => setFailedPlate(true)}/>
          <i className="dc-light dc-light-a"/><i className="dc-light dc-light-b"/>
          <canvas ref={canvas} width={WORLD.width} height={WORLD.height} aria-label={`${floor.name} battle map`}/>
        </div>
        {failedPlate && <div className="dc-room-error" role="alert">The chamber artwork could not load.
          <button className="dc-tool" onClick={() => {
            setFailedPlate(false); if (media.current) media.current.src = floor.art;
          }}>Retry</button></div>}
        <div className="dc-quest" role="status" aria-live="polite">
          <i aria-hidden="true"/><div><small>OBJECTIVE</small><strong>{view.objective}</strong></div>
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
            </> : view.phase === 'won' ? <button onClick={() => start([])}>Begin a new descent</button> :
            <button onClick={() => start(run.current.gifts)}>Retry this floor</button>}
          <button className="dc-secondary" onClick={onExit}>Return to title</button>
        </div>
      </div></div>}
    </main>
  );
}
