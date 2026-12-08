import { useEffect, useRef } from 'react';
import type { RaidWallet } from '../App';
import { useLeaderboard } from '../net/leaderboard';
import { useSelect, useStore } from '../state/store';
import { SKIN_COLORS, SKIN_NAMES } from './CharacterSelect';

export function Onboarding({ wallet }: { wallet?: RaidWallet }) {
  const store = useStore();
  const busy = useSelect((s) => s.status === 'joining');
  const skinId = useSelect((s) => s.skinId);
  const { total } = useLeaderboard();
  const asked = useRef(false);
  const authenticated = wallet?.authenticated ?? false;

  useEffect(() => {
    if (!authenticated) return;
    void store.signIn().then(() => {
      if (asked.current && store.getState().authenticated) {
        asked.current = false;
        void store.join();
      }
    });
  }, [authenticated, store]);

  function enter() {
    if (!authenticated) return void store.playAsGuest();
    void store.signIn().then(() => {
      if (store.getState().authenticated) void store.join();
    });
  }

  return (
    <section className="card raid-recruit">
      <p className="eyebrow">Online co-op · Solana devnet</p>
      <h2>The raid hall</h2>
      <p className="lede">Face the many-headed Heartrot together. Break its armor, dodge the volleys, and strike the exposed core.</p>
      <fieldset className="raid-markers">
        <legend>Your marker</legend>
        {SKIN_COLORS.map((color, index) => (
          <label key={color}>
            <input type="radio" name="marker" checked={index === skinId} onChange={() => store.setSkin(index)} />
            <span className="raid-swatch" style={{ backgroundColor: color }} />
            {SKIN_NAMES[index]}
          </label>
        ))}
      </fieldset>
      <div className="row">
        <button className="btn btn-primary" onClick={enter} disabled={busy}>
          {busy ? 'Taking a seat…' : authenticated ? 'Join raid' : 'Play as guest'}
        </button>
        {!authenticated && wallet && <button className="btn" disabled={!wallet.ready || busy} onClick={() => {
          asked.current = true;
          wallet.login();
        }}>Sign in</button>}
        <button className="link" onClick={() => store.showLeaderboard()}>Leaderboard</button>
      </div>
      {total !== null && <p className="fine">{total.toLocaleString()} raider runs recorded</p>}
    </section>
  );
}

export function SeatLoader() {
  const store = useStore();
  const status = useSelect((s) => s.status);

  if (status === 'error') {
    return (
      <section className="card warming" role="status">
        <p className="label">No seat yet</p>
        <div className="row">
          <button className="btn btn-primary" onClick={() => void store.join()}>
            Try again
          </button>
          <button className="link" onClick={() => void store.changeMarker()}>
            Change marker
          </button>
        </div>
      </section>
    );
  }

  const warming = status === 'warming';
  return (
    <section className="card warming" role="status" aria-live="polite" aria-busy="true">
      <p className="label">
        {warming ? 'Arena warming…' : 'Taking a seat…'}
        <span className="dot" aria-hidden="true" />
      </p>
      <p className="fine">
        {warming
          ? 'Preparing your arena…'
          : 'Finding the open arena · around three seconds.'}
      </p>
    </section>
  );
}
