import { PrivyProvider, getAccessToken, usePrivy } from '@privy-io/react-auth';
import { toSolanaWalletConnectors } from '@privy-io/react-auth/solana';
import App from './App';
import { setAuthSource } from './state/store';

setAuthSource(async () => {
  const token = await getAccessToken();
  if (!token) throw new Error('Your sign-in expired. Sign in again.');
  return token;
});

const connectors = toSolanaWalletConnectors();

function ConnectedRaid() {
  const { authenticated, ready, login, logout } = usePrivy();
  return <App wallet={{ authenticated, ready, login, logout }} />;
}

export default function WalletRaid() {
  return (
    <PrivyProvider
      appId={import.meta.env.VITE_PRIVY_APP_ID}
      config={{
        loginMethods: ['wallet'],
        appearance: {
          walletChainType: 'solana-only',
          showWalletLoginFirst: true,
          walletList: ['detected_solana_wallets', 'phantom', 'solflare', 'backpack'],
        },
        externalWallets: { solana: { connectors } },
        embeddedWallets: { ethereum: { createOnLogin: 'off' }, solana: { createOnLogin: 'off' } },
      }}
    >
      <ConnectedRaid />
    </PrivyProvider>
  );
}
