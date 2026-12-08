import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { DungeonMenu } from './screens/DungeonMenu';
import './styles.css';
import './dungeon-menu.css';

const Raid = import.meta.env.VITE_PRIVY_APP_ID
  ? lazy(() => import('./WalletRaid'))
  : lazy(() => import('./App'));

const entry = new URL(window.location.href);
if (entry.searchParams.get('mode') === 'solo') {
  entry.searchParams.set('mode', 'raid');
  window.history.replaceState(window.history.state, '', entry);
}

const game = entry.searchParams.get('mode') === 'raid'
  ? <Suspense fallback={<main className="dungeon-loading" role="status">Opening the raid hall…</main>}><Raid /></Suspense>
  : <DungeonMenu />;

createRoot(document.getElementById('root')!).render(<StrictMode>{game}</StrictMode>);
