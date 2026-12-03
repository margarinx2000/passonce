import { readFileSync, existsSync } from 'node:fs';

/**
 * Minimal .env loader (no dependency): KEY=VALUE lines, # comments.
 * Real secrets live only in .env (mode 600, gitignored). See .env.example
 * and BUILD-LOG.md for the full list the live gate must provide.
 */
export function loadEnv(path = new URL('../.env', import.meta.url).pathname) {
  if (existsSync(path)) {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
    }
  }
  // Filer id -> ENS subname label under the desk's parent name. The demo
  // filers are labelled "careful" and "sloppy" (careful.<desk>.eth etc.).
  const ensFilerLabels = {};
  if (process.env.FILER_CAREFUL_ACCOUNT_ID) ensFilerLabels[process.env.FILER_CAREFUL_ACCOUNT_ID] = 'careful';
  if (process.env.FILER_SLOPPY_ACCOUNT_ID) ensFilerLabels[process.env.FILER_SLOPPY_ACCOUNT_ID] = 'sloppy';
  if (process.env.FILER_WAHYUNI_ACCOUNT_ID) ensFilerLabels[process.env.FILER_WAHYUNI_ACCOUNT_ID] = 'wahyuni';

  return {
    deskAccountId: process.env.DESK_ACCOUNT_ID || '0.0.700000',
    deskPrivateKey: process.env.DESK_PRIVATE_KEY || '',
    deskName: process.env.DESK_NAME || 'passonce-desk',
    facilitatorUrl: process.env.FACILITATOR_URL || 'https://api.testnet.blocky402.com',
    facilitatorMode: process.env.FACILITATOR_MODE || 'mock',
    hcsTopicId: process.env.HCS_TOPIC_ID || '',
    payoutMode: process.env.PAYOUT_MODE || 'mock',
    port: Number(process.env.PORT || 4021),
    // ENS leg (Day 2): TIER_MODE=ens prices filers from their ENS records.
    // ENS_MODE picks the deployment: 'v2' (Sepolia ENSv2, the live target)
    // or 'v1' (Sepolia legacy, registration provably blocked there).
    tierMode: process.env.TIER_MODE || 'memory',
    ensMode: process.env.ENS_MODE || 'v1',
    ensRpcUrl: process.env.ENS_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com',
    ensOwnerPrivateKey: process.env.ENS_OWNER_PRIVATE_KEY || '',
    ensOwnerAddress: process.env.ENS_OWNER_ADDRESS || '',
    ensDeskName: process.env.ENS_DESK_NAME || 'passonce.eth',
    ensFilerLabels,
    // Uniswap leg (Day 3): CONVERTER_MODE=uniswap prices the pool top-up
    // through the Trading API. The API key is issued in the Uniswap
    // developer dashboard and lives in .env only; without it the gateway
    // answers 401 and createConverter() refuses to boot (loud, not silent).
    converterMode: process.env.CONVERTER_MODE || 'mock',
    uniswapApiKey: process.env.UNISWAP_API_KEY || '',
    uniswapChainId: Number(process.env.UNISWAP_CHAIN_ID || 8453),
    uniswapTokenIn: process.env.UNISWAP_TOKEN_IN || '',
    uniswapTokenOut: process.env.UNISWAP_TOKEN_OUT || '',
    uniswapTrancheAmountRaw: process.env.UNISWAP_TRANCHE_AMOUNT_RAW || '',
    baseRpcUrl: process.env.BASE_RPC_URL || '',
    baseDeskPrivateKey: process.env.BASE_DESK_PRIVATE_KEY || '',
    poolWallet: process.env.POOL_WALLET_ADDRESS || '',
  };
}
