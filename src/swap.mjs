/**
 * Fee-conversion interface — how the bounty pool gets topped up.
 *
 * The desk accumulates submission fees. On a schedule (and once on camera in
 * the demo) it converts a tranche of that fee income into the bounty pool's
 * payout token via a Uniswap swap, and the pool balance rises.
 *
 * Implementations:
 *  - MockConverter: records conversions in memory, 1:1, no markets.
 *  - UniswapConverter: the product form, via the Uniswap Trading API.
 *
 *    INTEGRATION POINTS (Day 3):
 *    - The desk's fee income accrues in HBAR on Hedera; the Trading API
 *      swaps on EVM chains. The honest bridge step (Hedera -> Base) is a
 *      separate, explicit transfer owned by the desk operator; this module
 *      covers the swap leg itself: quote -> permit/approval -> swap on Base,
 *      output token landing in the desk's pool wallet.
 *    - Needs: UNISWAP_API_KEY (Trading API), the desk's Base wallet key in
 *      .env (BASE_DESK_PRIVATE_KEY, never committed), and the pool wallet
 *      address. MONEY-MAP.md step 3 governs any mainnet funds: testnet
 *      first, Mantri confirms before anything real moves.
 *    - Until wired, UniswapConverter throws NotConfigured (loud, not silent).
 *    - FEEDBACK.md in the repo root documents the integration experience;
 *      the Uniswap prize requires it.
 */

export class NotConfigured extends Error {}

export class MockConverter {
  constructor() {
    this.conversions = [];
  }

  /** Convert `amountIn` of `assetIn` into `assetOut`; returns { txRef, amountOut }. */
  async convert({ assetIn, amountIn, assetOut }) {
    const txRef = `mock-swap-${this.conversions.length + 1}`;
    const record = { txRef, assetIn, amountIn, assetOut, amountOut: amountIn };
    this.conversions.push(record);
    return { txRef, amountOut: amountIn };
  }
}

export class UniswapConverter {
  constructor({ apiKey, walletKey, poolWallet }) {
    this.apiKey = apiKey;
    this.walletKey = walletKey;
    this.poolWallet = poolWallet;
  }

  async convert(_args) {
    // INTEGRATION POINT: Uniswap Trading API quote + swap (see header).
    throw new NotConfigured(
      'UniswapConverter is not wired yet (Day 3 Uniswap leg); use MockConverter until then',
    );
  }
}
