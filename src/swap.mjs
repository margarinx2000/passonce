import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base, baseSepolia } from 'viem/chains';

/**
 * Fee-conversion interface — how the bounty pool gets topped up.
 *
 * The desk accumulates submission fees in HBAR on Hedera. On a schedule
 * (and once on camera in the demo) it converts a tranche of that fee income
 * into the bounty pool's payout token, and the pool balance rises.
 *
 * The honest chain topology: the Trading API swaps on EVM chains, the fees
 * accrue on Hedera. The bridge step (Hedera -> Base) is a separate,
 * explicit transfer owned by the desk operator; this module covers the
 * swap leg itself: check_approval -> quote -> swap on the configured EVM
 * chain, output token landing in the desk's pool wallet.
 *
 * Implementations:
 *  - MockConverter: records conversions in memory, 1:1, no markets.
 *  - UniswapConverter: the product form, via the Uniswap Trading API
 *    (https://trade-api.gateway.uniswap.org/v1). Every request needs an
 *    `x-api-key` header; keys are issued in the Uniswap developer
 *    dashboard. Without a key the gateway answers 401 — the converter
 *    surfaces that precisely (see UniswapApiError) instead of guessing.
 *
 * Mode selection mirrors the other legs: CONVERTER_MODE=mock (default) or
 * CONVERTER_MODE=uniswap via createConverter(). Uniswap mode without
 * UNISWAP_API_KEY fails loudly at construction, never silently.
 */

export class NotConfigured extends Error {}

/** The gateway answered, but not with a quote/swap. Carries the raw detail. */
export class UniswapApiError extends Error {
  constructor({ status, errorCode, detail, requestId }) {
    super(`Uniswap Trading API ${status}: ${errorCode ?? 'error'} — ${detail ?? 'no detail'}${requestId ? ` (requestId ${requestId})` : ''}`);
    this.name = 'UniswapApiError';
    this.status = status;
    this.errorCode = errorCode;
    this.detail = detail;
    this.requestId = requestId;
  }
}

/**
 * A quote (and, when possible, the unsigned swap transaction) was obtained
 * but the swap could not be broadcast — e.g. no funded EVM wallet is
 * configured, or the quote routed to UniswapX (the /order flow, which this
 * converter deliberately does not fake). Carries the proof material so the
 * caller can show exactly how far the leg got.
 */
export class SwapNotExecuted extends Error {
  constructor(message, { quote, routing, swapTransaction } = {}) {
    super(message);
    this.name = 'SwapNotExecuted';
    this.quote = quote;
    this.routing = routing;
    this.swapTransaction = swapTransaction;
  }
}

const DEFAULT_API_BASE = 'https://trade-api.gateway.uniswap.org/v1';

/** Well-known tokens for the chains this desk converts on. */
export const UNISWAP_CHAINS = {
  8453: {
    name: 'Base',
    weth: '0x4200000000000000000000000000000000000006',
    usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    defaultRpcUrl: 'https://mainnet.base.org',
    viemChain: base,
  },
  84532: {
    name: 'Base Sepolia',
    weth: '0x4200000000000000000000000000000000000006',
    usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    defaultRpcUrl: 'https://sepolia.base.org',
    viemChain: baseSepolia,
  },
};

/**
 * Thin client for the Uniswap Trading API, shaped against the published
 * OpenAPI spec (GET /v1/api.json). Only the three calls the conversion leg
 * needs: /check_approval, /quote, /swap.
 */
export class UniswapTradingApiClient {
  constructor({ apiKey = '', baseUrl = DEFAULT_API_BASE, fetchImpl = fetch, universalRouterVersion = '2.0' } = {}) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetchImpl = fetchImpl;
    this.universalRouterVersion = universalRouterVersion;
  }

  async _post(path, body) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json',
      'x-universal-router-version': this.universalRouterVersion,
    };
    if (this.apiKey) headers['x-api-key'] = this.apiKey;
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON body: surface raw below */ }
    if (!res.ok) {
      throw new UniswapApiError({
        status: res.status,
        errorCode: parsed?.errorCode ?? (res.status === 401 ? 'Unauthorized' : `http_${res.status}`),
        detail: parsed?.detail ?? (text || res.statusText),
        requestId: parsed?.requestId,
      });
    }
    return parsed;
  }

  /**
   * POST /quote. Required by the API: type, amount (smallest units),
   * tokenIn/tokenOut + chain ids, swapper. Returns the QuoteResponse
   * wrapper { requestId, routing, quote } — `routing` decides the next
   * call: CLASSIC/WRAP/UNWRAP/BRIDGE -> /swap, DUTCH or PRIORITY -> /order.
   */
  async quote({ type = 'EXACT_INPUT', amount, tokenIn, tokenOut, tokenInChainId, tokenOutChainId, swapper, slippageTolerance = 0.5, routingPreference = 'BEST_PRICE', protocols, recipient } = {}) {
    for (const [field, value] of Object.entries({ amount, tokenIn, tokenOut, tokenInChainId, swapper })) {
      if (value === undefined || value === null || value === '') {
        throw new Error(`UniswapTradingApiClient.quote: missing required field ${field}`);
      }
    }
    const body = {
      type,
      amount: String(amount),
      tokenIn,
      tokenOut,
      tokenInChainId,
      tokenOutChainId: tokenOutChainId ?? tokenInChainId,
      swapper,
      slippageTolerance,
      routingPreference,
    };
    if (protocols) body.protocols = protocols;
    if (recipient) body.recipient = recipient;
    return this._post('/quote', body);
  }

  /** POST /check_approval — returns { approval, cancel } tx requests or nulls. */
  async checkApproval({ walletAddress, token, amount, chainId, tokenOut, tokenOutChainId } = {}) {
    const body = { walletAddress, token, amount: String(amount), chainId };
    if (tokenOut) body.tokenOut = tokenOut;
    if (tokenOutChainId) body.tokenOutChainId = tokenOutChainId;
    return this._post('/check_approval', body);
  }

  /** POST /swap — pass the quote object from /quote; returns { swap } tx. */
  async createSwap({ quote, signature, permitData, simulateTransaction } = {}) {
    if (!quote) throw new Error('UniswapTradingApiClient.createSwap: quote is required');
    const body = { quote };
    if (signature) body.signature = signature;
    if (permitData) body.permitData = permitData;
    if (simulateTransaction !== undefined) body.simulateTransaction = simulateTransaction;
    return this._post('/swap', body);
  }
}

/**
 * Default executor: signs and broadcasts an API-built transaction with the
 * desk's EVM wallet (viem), waits for the receipt, returns the tx hash.
 * The wallet key comes from .env only (BASE_DESK_PRIVATE_KEY).
 */
export function createViemExecutor({ privateKey, rpcUrl, chain }) {
  const account = privateKeyToAccount(privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`);
  const wallet = createWalletClient({ account, chain, transport: http(rpcUrl) });
  const pub = createPublicClient({ chain, transport: http(rpcUrl) });
  return {
    address: account.address,
    async send(tx) {
      const hash = await wallet.sendTransaction({
        to: tx.to,
        data: tx.data,
        value: tx.value ? BigInt(tx.value) : 0n,
        ...(tx.gasLimit || tx.gas ? { gas: BigInt(tx.gasLimit ?? tx.gas) } : {}),
      });
      const receipt = await pub.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error(`swap transaction ${hash} reverted on-chain`);
      return { txHash: hash, receipt };
    },
  };
}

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
  /**
   * @param {object} opts
   * @param {UniswapTradingApiClient} opts.client  Trading API client.
   * @param {number} [opts.chainId=8453]           Chain the swap executes on.
   * @param {string} [opts.tokenIn]                Input token (default: chain WETH).
   * @param {string} [opts.tokenOut]               Output/pool token (default: chain USDC).
   * @param {string} [opts.swapper]                Wallet that owns tokenIn.
   * @param {string} [opts.recipient]              Where tokenOut lands (default: swapper).
   * @param {string} [opts.trancheAmountRaw]       Operator-set swap size (tokenIn
   *   smallest units) used when the Desk calls convert() with its symbolic
   *   HBAR tranche — the bridged amount actually sitting on the EVM chain.
   * @param {object} [opts.executor]               { address, send(tx) } — signs
   *   and broadcasts. Without one, convert() quotes for real and then throws
   *   SwapNotExecuted carrying the quote + unsigned swap transaction.
   */
  constructor({ client, chainId = 8453, tokenIn, tokenOut, swapper, recipient, trancheAmountRaw, executor, slippageTolerance = 0.5 } = {}) {
    if (!client) throw new NotConfigured('UniswapConverter requires a UniswapTradingApiClient');
    const chain = UNISWAP_CHAINS[chainId];
    if (!chain) throw new NotConfigured(`UniswapConverter: no token table for chain ${chainId} (known: ${Object.keys(UNISWAP_CHAINS).join(', ')})`);
    this.client = client;
    this.chainId = chainId;
    this.chain = chain;
    this.tokenIn = tokenIn ?? chain.weth;
    this.tokenOut = tokenOut ?? chain.usdc;
    this.swapper = swapper ?? executor?.address;
    this.recipient = recipient ?? this.swapper;
    this.trancheAmountRaw = trancheAmountRaw;
    this.executor = executor ?? null;
    this.slippageTolerance = slippageTolerance;
    this.conversions = [];
  }

  /**
   * Run the conversion leg: check_approval -> quote -> swap.
   *
   * Desk-shaped calls ({ assetIn: 'HBAR', amountIn: <tinybar>, assetOut:
   * 'POOL' }) are accepted: the swap amount is the operator-configured
   * trancheAmountRaw (the bridged funds actually on the EVM chain), and the
   * result records both denominations. Direct calls may pass
   * { amountInRaw, tokenIn, tokenOut, chainId } explicitly.
   *
   * Returns { txRef, amountOut, quote, routing, chainId } on execution.
   * Throws SwapNotExecuted (carrying the live quote) when the swap cannot
   * be broadcast, and UniswapApiError when the gateway itself refuses —
   * e.g. 401 when no API key is configured.
   */
  async convert(args = {}) {
    const tokenIn = args.tokenIn ?? this.tokenIn;
    const tokenOut = args.tokenOut ?? this.tokenOut;
    const chainId = args.chainId ?? this.chainId;
    const amountInRaw = args.amountInRaw ?? this.trancheAmountRaw;
    if (!amountInRaw) {
      throw new NotConfigured(
        'UniswapConverter.convert: no swap amount — pass amountInRaw (tokenIn smallest units) or configure UNISWAP_TRANCHE_AMOUNT_RAW. ' +
        'The desk\'s HBAR-denominated tranche cannot be swapped directly: the operator bridges fee income to the EVM chain first (see src/swap.mjs header).',
      );
    }
    if (!this.swapper) {
      throw new NotConfigured('UniswapConverter: no swapper wallet — configure BASE_DESK_PRIVATE_KEY (its address owns the input token) or pass swapper');
    }

    const quoteResponse = await this.client.quote({
      amount: String(amountInRaw),
      tokenIn,
      tokenOut,
      tokenInChainId: chainId,
      tokenOutChainId: chainId,
      swapper: this.swapper,
      recipient: this.recipient,
      slippageTolerance: this.slippageTolerance,
      // AMM protocols only: keeps routing on the CLASSIC /swap path this
      // converter implements end to end (UniswapX routes to /order).
      protocols: ['V2', 'V3', 'V4'],
    });
    const { routing, quote } = quoteResponse;
    const amountOut = quote?.output?.amount;

    if (routing !== 'CLASSIC' && routing !== 'WRAP' && routing !== 'UNWRAP' && routing !== 'BRIDGE') {
      throw new SwapNotExecuted(
        `quote routed via ${routing ?? 'unknown'} (UniswapX /order flow); this converter executes the CLASSIC /swap path only and will not fake the order flow`,
        { quote, routing },
      );
    }

    const swapResponse = await this.client.createSwap({ quote });
    const swapTransaction = swapResponse?.swap;
    if (!swapTransaction) {
      throw new SwapNotExecuted('Trading API returned no swap transaction for a CLASSIC quote', { quote, routing });
    }

    if (!this.executor) {
      throw new SwapNotExecuted(
        'live quote and unsigned swap transaction obtained, but no EVM executor is configured (BASE_DESK_PRIVATE_KEY + BASE_RPC_URL), so nothing was broadcast',
        { quote, routing, swapTransaction },
      );
    }

    // Permit2/ERC20 approval first, when the API says one is needed.
    const approval = await this.client.checkApproval({
      walletAddress: this.swapper, token: tokenIn, amount: String(amountInRaw), chainId,
      tokenOut, tokenOutChainId: chainId,
    });
    if (approval?.approval) await this.executor.send(approval.approval);

    const { txHash } = await this.executor.send(swapTransaction);
    const record = {
      txRef: txHash,
      assetIn: args.assetIn ?? tokenIn,
      amountIn: args.amountIn ?? String(amountInRaw),
      assetOut: args.assetOut ?? tokenOut,
      amountOut,
      amountInRaw: String(amountInRaw),
      tokenIn, tokenOut, chainId, routing,
      quoteRequestId: quoteResponse.requestId,
    };
    this.conversions.push(record);
    return { txRef: txHash, amountOut, quote, routing, chainId };
  }
}

/**
 * Build the converter for the configured mode, mirroring createVerdictLog /
 * createPayout. CONVERTER_MODE=uniswap without UNISWAP_API_KEY is a hard
 * stop with the exact remedy named — the key is issued in the Uniswap
 * developer dashboard (developers.uniswap.org) and belongs in .env only.
 */
export function createConverter(env = {}) {
  const mode = env.converterMode ?? 'mock';
  if (mode !== 'uniswap') return new MockConverter();

  if (!env.uniswapApiKey) {
    throw new NotConfigured(
      'CONVERTER_MODE=uniswap but UNISWAP_API_KEY is not set in .env. The Uniswap Trading API rejects every request without an x-api-key header ' +
      '(verified live: POST /v1/quote without a key -> 401 {"errorCode":"Unauthorized","detail":"Unauthenticated api key or session"}). ' +
      'Create a key at developers.uniswap.org/dashboard and put it in .env as UNISWAP_API_KEY.',
    );
  }
  const chainId = env.uniswapChainId ?? 8453;
  const chain = UNISWAP_CHAINS[chainId];
  if (!chain) throw new NotConfigured(`UNISWAP_CHAIN_ID=${chainId} has no token table (known: ${Object.keys(UNISWAP_CHAINS).join(', ')})`);
  const client = new UniswapTradingApiClient({ apiKey: env.uniswapApiKey });
  let executor = null;
  if (env.baseDeskPrivateKey) {
    executor = createViemExecutor({
      privateKey: env.baseDeskPrivateKey,
      rpcUrl: env.baseRpcUrl ?? chain.defaultRpcUrl,
      chain: chain.viemChain,
    });
  }
  return new UniswapConverter({
    client,
    chainId,
    tokenIn: env.uniswapTokenIn,
    tokenOut: env.uniswapTokenOut,
    swapper: executor?.address,
    recipient: env.poolWallet,
    trancheAmountRaw: env.uniswapTrancheAmountRaw,
    executor,
  });
}
