import { loadEnv } from '../src/config.mjs';
import {
  UniswapTradingApiClient, UniswapConverter, UniswapApiError, SwapNotExecuted,
  UNISWAP_CHAINS, createViemExecutor,
} from '../src/swap.mjs';

/**
 * Uniswap leg proof driver.
 *
 *   node scripts/quote-uniswap.mjs
 *
 * Read-only until the very last step: it asks the live Trading API for a
 * quote on the configured conversion pair (default WETH -> USDC on Base).
 * With BASE_DESK_PRIVATE_KEY configured it goes on to execute the swap
 * through UniswapConverter; without one it stops at the quote + unsigned
 * swap transaction and says so.
 *
 * If UNISWAP_API_KEY is not set, the script still makes ONE live quote
 * attempt through our own client and prints the gateway's actual answer —
 * that 401 is the blocker evidence, captured, not assumed. Exit code 2.
 *
 * No key material is ever printed. A quote moves no funds.
 */

const env = loadEnv();
const chainId = env.uniswapChainId;
const chain = UNISWAP_CHAINS[chainId];
if (!chain) {
  console.error(`UNISWAP_CHAIN_ID=${chainId} has no token table (known: ${Object.keys(UNISWAP_CHAINS).join(', ')})`);
  process.exit(1);
}
const tokenIn = env.uniswapTokenIn || chain.weth;
const tokenOut = env.uniswapTokenOut || chain.usdc;
const amountInRaw = env.uniswapTrancheAmountRaw || '1000000000000000'; // 0.001 WETH probe

console.log(`Uniswap Trading API proof — ${chain.name} (chain ${chainId})`);
console.log(`pair: ${tokenIn} -> ${tokenOut}, amountInRaw ${amountInRaw}`);
console.log(`UNISWAP_API_KEY: ${env.uniswapApiKey ? 'set (value not printed)' : 'NOT SET'}`);

const client = new UniswapTradingApiClient({ apiKey: env.uniswapApiKey });

let executor = null;
if (env.baseDeskPrivateKey) {
  executor = createViemExecutor({
    privateKey: env.baseDeskPrivateKey,
    rpcUrl: env.baseRpcUrl || chain.defaultRpcUrl,
    chain: chain.viemChain,
  });
}
const swapper = executor?.address ?? env.ensOwnerAddress ?? null;
if (!swapper) {
  console.error('no swapper address available (set BASE_DESK_PRIVATE_KEY or ENS_OWNER_ADDRESS)');
  process.exit(1);
}
console.log(`swapper: ${swapper}`);

try {
  const converter = new UniswapConverter({
    client, chainId, tokenIn, tokenOut, swapper,
    recipient: env.poolWallet || undefined,
    executor,
  });
  const result = await converter.convert({ amountInRaw });
  console.log('SWAP EXECUTED');
  console.log(`tx: ${result.txRef}`);
  console.log(`routing: ${result.routing}, amountOut: ${result.amountOut} (tokenOut smallest units)`);
} catch (err) {
  if (err instanceof UniswapApiError && err.status === 401) {
    console.error('BLOCKED at the Trading API auth boundary. Live gateway answer:');
    console.error(`  HTTP ${err.status}  errorCode=${err.errorCode}  detail="${err.detail}"  requestId=${err.requestId}`);
    console.error('Remedy: create an API key at developers.uniswap.org/dashboard and set UNISWAP_API_KEY in .env.');
    console.error('Everything downstream (client, converter, wiring, tests) is implemented; no quote or swap is possible until the key exists.');
    process.exit(2);
  }
  if (err instanceof SwapNotExecuted) {
    console.log('QUOTE OBTAINED, swap not broadcast:');
    console.log(`  reason: ${err.message}`);
    if (err.quote) {
      console.log(`  routing: ${err.routing}, input: ${err.quote.input?.amount} ${err.quote.input?.token}, output: ${err.quote.output?.amount} ${err.quote.output?.token}`);
      console.log(`  priceImpact: ${err.quote.priceImpact}, gasFeeUSD: ${err.quote.gasFeeUSD}`);
    }
    if (err.swapTransaction) console.log(`  unsigned swap tx: to ${err.swapTransaction.to}, value ${err.swapTransaction.value ?? '0'}`);
    process.exit(0);
  }
  throw err;
}
