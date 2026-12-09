import { useEffect, useRef, useState } from 'react';
import { weeklyMonday, weeklyNumber, type Trophy, type Victory } from '@heartrot/client';
import trophies from './raid-trophies.webp';
import './honors.css';

type Archive = { week: number; solo: Victory[]; party: Victory[]; recent: Victory[]; trophies: Trophy[] };
const medals = [
  ['Saw blade', 'Clear Medium'],
  ['Harpoon', 'Clear Hard'],
  ['Cracked-heart crest', 'Clear a raid without anyone falling'],
] as const;

export function Honors({ mine, onClose }: { mine?: string; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [week, setWeek] = useState(() => weeklyNumber(Date.now()));
  const [profile, setProfile] = useState(mine ?? '');
  const [data, setData] = useState<Archive | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt,setAttempt] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    setFailed(false); setData(null);
    fetch('/api/honors?' + new URLSearchParams({week:String(week),raider:profile}), {signal:ctrl.signal})
      .then(async r => { if (!r.ok) throw Error(); return await r.json() as Archive; })
      .then(value => { if (!ctrl.signal.aborted) setData(value); })
      .catch(() => { if (!ctrl.signal.aborted) setFailed(true); });
    return () => ctrl.abort();
  },[week,profile,attempt]);
  const receipt = (run: Victory) => '/api/victory?address='+encodeURIComponent(run.address);
  function raiders(run: Victory) {
    return run.raiders.map((tag,i) => <button type="button" key={run.profiles[i]} className="honor-raider"
      aria-label={'Inspect trophies for '+tag} onClick={() => setProfile(run.profiles[i]!)}>{tag}</button>);
  }
  function rankings(title: string, runs: Victory[]) {
    return <section><h3>{title}</h3>{runs.length ? <ol>{runs.map(run => <li key={run.address}>
      {raiders(run)} <a href={receipt(run)} target="_blank" rel="noreferrer">{(run.ticks/10).toFixed(1)} s</a>
    </li>)}</ol> : <p>No clears this week.</p>}</section>;
  }
  const date = new Date(weeklyMonday(week)).toISOString().slice(0,10);
  return <dialog ref={dialog} className="honor-wall" onClose={onClose} aria-labelledby="honor-title"
    onKeyDown={e=>e.stopPropagation()} onKeyUp={e=>e.stopPropagation()}>
    <header><h2 id="honor-title">Raid trophy wall</h2><button onClick={()=>dialog.current?.close()} aria-label="Close trophy wall">×</button></header>
    {failed ? <p role="status">Raid records could not be loaded. <button onClick={()=>setAttempt(n=>n+1)}>Retry</button></p> :
    !data ? <p role="status">Reading finalized raids…</p> : <>
      <p>{profile ? (profile === mine ? 'Your trophies' : 'Raider trophies') : 'Select a raider from a completed run to inspect their trophies.'}
        {mine && profile!==mine && <button onClick={()=>setProfile(mine)}>My trophies</button>}</p>
      <div className="honor-medals">{medals.map(([name, goal], i) => {
        const win=data.trophies.find(t=>t.name===name)?.run;
        return <article key={name} data-earned={!!win}><div className="honor-icon" style={{backgroundImage:`url(${trophies})`, backgroundPosition:`${i*50}% center`,backgroundSize:'300% 100%'}} aria-hidden="true" />
          <strong>{name}</strong>{win ? <a href={receipt(win)} target="_blank" rel="noreferrer">{['Easy','Medium','Hard'][win.difficulty]} · Raid {win.arenaId}</a> : <small>{goal}</small>}
        </article>;
      })}</div>
      <header><h2>Weekly descent</h2><div><button aria-label="Previous week" onClick={()=>setWeek(w=>w-1)}>‹</button>
        <time>{date} UTC</time><button aria-label="Next week" disabled={week>=weeklyNumber(Date.now())} onClick={()=>setWeek(w=>w+1)}>›</button></div></header>
      {new URLSearchParams(location.search).get('descent') !== 'weekly' && <p><a href="?mode=raid&descent=weekly">Enter weekly descent · Hard</a></p>}
      <div className="honor-ranks">{rankings('Solo clears',data.solo)}{rankings('Party clears',data.party)}</div>
      {data.recent.length>0 && <section><h3>Recent victors</h3>{data.recent.map(run=><div key={run.address}>{raiders(run)}</div>)}</section>}
    </>}
  </dialog>;
}
