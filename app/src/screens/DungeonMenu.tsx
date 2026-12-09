import { Honors } from '../ui/Honors';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { isMuted, play, setMuted } from '../render/sfx';

const ICONS = {
  arch: 'M2 15V6h2V4h2V2h4v2h2v2h2v9h-4V8H9V6H7v2H6v7z',
  book: 'M1 3h5v1h2v1h1V4h2V3h4v10h-4v1H9v1H7v-1H5v-1H1zm2 2v6h3v1h1V6H5V5zm7 1v6h1v-1h2V5h-2v1z',
  sound: 'M1 6h3l4-4v12l-4-4H1zm9-2h1v1h1v6h-1v1h-1v-2h1V6h-1zm3-2h1v2h1v8h-1v2h-1v-3h1V5h-1z',
  mute: 'M1 6h3l4-4v12l-4-4H1zm9-1h1v1h1v1h1V6h1V5h1v2h-1v2h1v2h-1v-1h-1V9h-1v1h-1v1h-1V9h1V7h-1z',
  sword: 'M11 1h4v4L8 12l1 1-1 1-2-2-3 3-2-2 3-3-2-2 1-1 2 2z',
  arrow: 'M2 7h9V5H9V3h2v2h2v2h2v2h-2v2h-2v2H9v-2h2V9H2z',
  corners: 'M1 1h5v2H3v3H1zm9 0h5v5h-2V3h-3zM1 10h2v3h3v2H1zm12 0h2v5h-5v-2h3z',
  steps: 'M1 12h4V9h3V6h3V3h4v10H1z',
  pin: 'M5 1h6v1h2v2h1v5h-2v2h-2v2H9v2H7v-2H6v-2H4V9H2V4h1V2h2zm1 3v4h4V4z',
  close: 'M2 2h2v2h2v2h2v1h1V6h1V4h2V2h2v2h-1v2h-2v2h-1v1h1v1h2v2h1v2h-2v-1h-2v-2H8v-1H7v1H6v2H4v1H2v-2h2v-2h2V8H5V7H4V6H2z',
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return <svg className="menu-icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" shapeRendering="crispEdges"><path d={ICONS[name]} fillRule="evenodd" /></svg>;
}

const GATES = [
  { name: 'Easy', position: 'West gate', art: '/dungeon/floor-1.webp', hue: '#a9ce91',
    guide: 'Take the left arch to learn the fight. Aim for the thorn clusters first. Each one you break takes a source of incoming fire off the field.' },
  { name: 'Medium', position: 'Center gate', art: '/dungeon/floor-2.webp', hue: '#ecc17c',
    guide: 'The chain saw sweeps a quarter of the dais. Step clear of the marked arc or shoot the saw at its mounting point to break it.' },
  { name: 'Hard', position: 'East gate', art: '/dungeon/floor-3.webp', hue: '#fa8b92',
    guide: 'Heartrot carries a chain saw and a harpoon. Leave the marked harpoon lane before the hook lands. A pillar can catch the hook and jam the winch. A broken saw can roll into a thorn cluster.' },
] as const;

type Page = 'controls' | number;

function FieldGuide({ initial, onClose }: { initial: Page; onClose: () => void }) {
  const el = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<Page>(initial);
  useEffect(() => { el.current?.showModal(); }, []);
  const gate = typeof page === 'number' ? GATES[page] : undefined;
  return (
    <dialog className="field-guide" ref={el} aria-labelledby="guide-title" onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) el.current?.close(); }}>
      <div className="guide-inside">
        <div className="guide-head">
          <div><p className="menu-kicker"><Icon name="book" /> Field guide</p><h2 id="guide-title">{gate ? gate.position : 'Surviving the raid'}</h2></div>
          <button className="menu-tool" aria-label="Close field guide" onClick={() => el.current?.close()}><Icon name="close" /></button>
        </div>
        <nav className="guide-tabs" aria-label="Guide sections">
          <button aria-pressed={page === 'controls'} onClick={() => setPage('controls')}>Controls</button>
          {GATES.map((gate, i) => <button key={gate.name} aria-pressed={page === i} onClick={() => setPage(i)}>{gate.name}</button>)}
        </nav>
        {gate ? (
          <div className="guide-floor">
            <img src={gate.art} alt="" />
            <p className="guide-enemy">Difficulty <b>{gate.name}</b></p>
            <p className="guide-prose">{gate.guide}</p>
          </div>
        ) : (
          <div className="guide-controls">
            <p className="guide-prose">Walk north from the raid hall to choose a difficulty for the party. Shoot both chain locks in the Ossuary. Beyond the bridge, silence the Forge bell and flank the shieldbearer. Choose a relic before taking the north arch to Heartrot. The south stair in the hall leads to the practice range.</p>
            <dl>{[['Move', 'WASD / Arrows'], ['Fire bow', 'Tap Space'], ['Charge beam', 'Hold still + release Space'], ['Dodge', 'Shift'], ['Heartburst', 'Q at full charge'], ['Transaction log', 'Backtick']].map(([action, key]) =>
              <div key={action}><dt>{action}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl>
            <p className="guide-note">On touchscreens, drag on the left to move and hold on the right to draw. In raids with Dodge and Heartburst on the action bar, land hits or dodge a hit at the last moment to charge your burst.</p>
          </div>
        )}
      </div>
    </dialog>
  );
}

export function DungeonMenu() {
  const [guide, setGuide] = useState<Page | null>(null);
  const [muted, updateMuted] = useState(isMuted);
  const [full, setFull] = useState(() => Boolean(document.fullscreenElement));
  const [honors,setHonors] = useState(false);
  const [screenError, setScreenError] = useState('');
  const hero = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function changed() { setFull(Boolean(document.fullscreenElement)); }
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);

  function sound() {
    setMuted(!muted);
    updateMuted(!muted);
    if (muted) play('chargeReady');
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      setScreenError('');
    } catch { setScreenError('Fullscreen is unavailable in this window.'); }
  }

  return (
    <div className="dungeon-menu" ref={menu}>
      <a className="menu-skip" href="#dungeon-atlas">Skip to dungeon atlas</a>
      <header className="menu-bar">
        <div className="menu-bar-inner">
          <a className="menu-brand" href={window.location.pathname} aria-label="Heartrot main menu"><img src="/favicon-32.png" alt="" width="34" height="34" />HEARTROT</a>
          <nav className="menu-nav" aria-label="Main navigation">
            <button className="menu-nav-active" aria-current="page" onClick={() => menu.current?.scrollTo({top: 0})}><Icon name="arch" /> Dungeon</button>
            <button onClick={() => setGuide('controls')}><Icon name="book" /> Field guide</button>
            <button onClick={() => setHonors(true)}>Trophy wall</button>
          </nav>
          <div className="menu-tools">
            <button className="menu-tool sound-tool" onClick={sound} aria-label={muted ? 'Unmute sound' : 'Mute sound'} aria-pressed={!muted} title={muted ? 'Unmute sound' : 'Mute sound'}>
              <Icon name={muted ? 'mute' : 'sound'} /><span>Sound {muted ? 'off' : 'on'}</span>
            </button>
            {document.fullscreenEnabled && <button className="menu-tool full-tool" onClick={() => void fullscreen()} aria-label={full ? 'Exit fullscreen' : 'Enter fullscreen'} title={full ? 'Exit fullscreen' : 'Enter fullscreen'}><Icon name="corners" /></button>}
          </div>
        </div>
      </header>
      {screenError && <p role="status" className="menu-error">{screenError}</p>}
      <main>
        <section className="threshold" ref={hero} aria-labelledby="game-name" onPointerMove={(e) => {
          if (e.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
          const r = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width - .5;
          const y = (e.clientY - r.top) / r.height - .5;
          e.currentTarget.style.setProperty('--pan', x * 8 + 'px');
          e.currentTarget.style.setProperty('--yaw', x * .65 + 'deg');
          e.currentTarget.style.setProperty('--pitch', -y * .5 + 'deg');
        }} onPointerLeave={() => {
          for (const prop of ['--pan', '--yaw', '--pitch']) hero.current?.style.removeProperty(prop);
        }}>
          <img className="threshold-art" src="/dungeon/threshold.webp" alt="" fetchPriority="high" />
          <div className="threshold-light" aria-hidden="true" />
          <div className="threshold-embers" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ '--n': i, left: (5 + (i * 37) % 92) + '%', bottom: ((i * 19) % 38) + '%' } as CSSProperties} />)}</div>
          <div className="threshold-inner">
            <div className="threshold-copy">
              <p className="menu-kicker hero-kicker"><span className="ornament" /> Co-op dungeon RPG · Solana devnet</p>
              <h1 id="game-name" aria-label="Heartrot">Heart<span>rot</span></h1>
              <p className="threshold-subtitle">The Dungeon Below</p>
              <p className="threshold-intro">Something still beats below the raid hall. Draw your bow, break its thorn-covered armor, and strike the heart with your party.</p>
              <div className="menu-actions">
                <a className="descend-action" href="?mode=raid" onClick={() => play('door')}><Icon name="sword" /> Enter raid <Icon name="arrow" /></a>
                <a className="raid-action" href="?mode=raid&descent=weekly" onClick={()=>play('door')}>Weekly descent</a>
                <button className="raid-action" onClick={() => setGuide('controls')}><Icon name="book" /> How to play</button>
              </div>
            </div>
            <div className="threshold-location"><Icon name="pin" /> The Threshold</div>
          </div>
        </section>
        <section className="dungeon-atlas" id="dungeon-atlas" aria-labelledby="atlas-title">
          <div className="atlas-inner">
            <div className="atlas-heading"><h2 id="atlas-title"><Icon name="steps" /> Dungeon atlas</h2><span className="atlas-rule" /><span className="atlas-count">3 difficulty gates</span></div>
            <div className="atlas-floors">{GATES.map((f, i) => (
              <button className="atlas-floor" key={f.name} onClick={() => setGuide(i)} aria-label={f.position + ', ' + f.name} style={{'--floor-accent': f.hue} as CSSProperties}>
                <img src={f.art} alt="" />
                <span className="atlas-floor-copy"><span className="atlas-number">{f.position}</span><strong>{f.name}</strong></span>
                <span className="atlas-arrow"><Icon name="arrow" /></span>
              </button>
            ))}</div>
          </div>
        </section>
      </main>
      {honors && <Honors onClose={()=>setHonors(false)} />}
      {guide !== null && <FieldGuide initial={guide} onClose={() => setGuide(null)} />}
    </div>
  );
}
