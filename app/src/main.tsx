import { lazy, StrictMode, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DungeonMenu } from './screens/DungeonMenu';
import './styles.css';
import './dungeon-menu.css';

const Campaign = lazy(() => import('./campaign/DungeonCampaign').then(({ DungeonCampaign }) => ({ default: DungeonCampaign })));
const Raid = import.meta.env.VITE_PRIVY_APP_ID
  ? lazy(() => import('./WalletRaid'))
  : lazy(() => import('./App'));

function Game() {
  const direct = new URLSearchParams(window.location.search).get('mode');
  const [inCampaign, setInCampaign] = useState(direct === 'solo');
  if (direct !== 'raid' && !inCampaign) return <DungeonMenu onEnter={() => setInCampaign(true)} />;

  return (
    <Suspense fallback={<main className="dungeon-loading" role="status">Opening the dungeon…</main>}>
      {direct === 'raid' ? <Raid /> : <Campaign onExit={() => setInCampaign(false)} />}
    </Suspense>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Game /></StrictMode>);
