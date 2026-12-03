import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  UniswapTradingApiClient, UniswapConverter, UniswapApiError, SwapNotExecuted,
  NotConfigured, MockConverter, createConverter, UNISWAP_CHAINS,
} from '../src/swap.mjs';

const SWAPPER = '0x3856bcd76E8DE9d224Fd6D7c5c2462283Cc3DC53';
const BASE = UNISWAP_CHAINS[8453];

function fakeFetch(responder) {
  const calls = [];
  const impl = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    const { status, json } = await responder(url, JSON.parse(opts.body));
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: '',
      text: async () => JSON.stringify(json),
    };
  };
  impl.calls = calls;
  return impl;
}

const classicQuoteResponse = {
  requestId: 'req-quote-1',
  routing: 'CLASSIC',
  quote: {
    input: { amount: '1000000000000000', token: BASE.weth },
    output: { amount: '3123456', token: BASE.usdc },
    priceImpact: '0.01',
    gasFeeUSD: '0.02',
  },
};

test('client.quote sends the documented shape with the api key header', async () => {
  const fetchImpl = fakeFetch(async () => ({ status: 200, json: classicQuoteResponse }));
  const client = new UniswapTradingApiClient({ apiKey: 'test-key', fetchImpl });
  const out = await client.quote({
    amount: '1000000000000000', tokenIn: BASE.weth, tokenOut: BASE.usdc,
    tokenInChainId: 8453, swapper: SWAPPER,
  });
  assert.equal(out.routing, 'CLASSIC');
  const call = fetchImpl.calls[0];
  assert.equal(call.url, 'https://trade-api.gateway.uniswap.org/v1/quote');
  assert.equal(call.opts.method, 'POST');
  assert.equal(call.opts.headers['x-api-key'], 'test-key');
  assert.equal(call.opts.headers['content-type'], 'application/json');
  assert.equal(call.opts.headers.accept, 'application/json');
  assert.equal(call.body.tokenOutChainId, 8453); // defaults to tokenInChainId
  assert.equal(call.body.type, 'EXACT_INPUT');
  assert.equal(call.body.swapper, SWAPPER);
});

test('client maps the gateway 401 into a precise UniswapApiError', async () => {
  const fetchImpl = fakeFetch(async () => ({
    status: 401,
    json: { errorCode: 'Unauthorized', detail: 'Unauthenticated api key or session', requestId: 'req-401' },
  }));
  const client = new UniswapTradingApiClient({ apiKey: '', fetchImpl });
  await assert.rejects(
    () => client.quote({ amount: '1', tokenIn: BASE.weth, tokenOut: BASE.usdc, tokenInChainId: 8453, swapper: SWAPPER }),
    (err) => {
      assert.ok(err instanceof UniswapApiError);
      assert.equal(err.status, 401);
      assert.equal(err.errorCode, 'Unauthorized');
      assert.equal(err.requestId, 'req-401');
      return true;
    },
  );
  // No key configured -> the x-api-key header is absent, not sent empty.
  assert.equal(fetchImpl.calls[0].opts.headers['x-api-key'], undefined);
});

test('client.quote refuses to send without the required fields', async () => {
  const client = new UniswapTradingApiClient({ apiKey: 'k', fetchImpl: fakeFetch(async () => ({ status: 200, json: {} })) });
  await assert.rejects(() => client.quote({ amount: '1', tokenIn: BASE.weth }), /missing required field/);
});

function fakeClient({ routing = 'CLASSIC', approval = null } = {}) {
  const calls = [];
  return {
    calls,
    async quote(params) {
      calls.push(['quote', params]);
      return {
        requestId: 'req-q',
        routing,
        quote: {
          input: { amount: params.amount, token: params.tokenIn },
          output: { amount: '3123456', token: params.tokenOut },
        },
      };
    },
    async checkApproval(params) {
      calls.push(['checkApproval', params]);
      return { requestId: 'req-a', approval, cancel: null };
    },
    async createSwap(params) {
      calls.push(['createSwap', params]);
      return { requestId: 'req-s', swap: { to: '0xRouter', data: '0xdead', value: '0' } };
    },
  };
}

test('converter executes approval then swap and returns the tx ref', async () => {
  const sent = [];
  const executor = {
    address: SWAPPER,
    async send(tx) { sent.push(tx); return { txHash: `0xtx${sent.length}` }; },
  };
  const approvalTx = { to: '0xPermit2', data: '0xbeef', value: '0' };
  const converter = new UniswapConverter({
    client: fakeClient({ approval: approvalTx }), chainId: 8453, executor,
  });
  const result = await converter.convert({ amountInRaw: '1000000000000000' });
  assert.equal(result.txRef, '0xtx2'); // approval first, swap second
  assert.equal(sent[0], approvalTx);
  assert.equal(sent[1].to, '0xRouter');
  assert.equal(result.amountOut, '3123456');
  assert.equal(converter.conversions.length, 1);
  assert.equal(converter.conversions[0].routing, 'CLASSIC');
});

test('converter without an executor quotes for real, then refuses to pretend', async () => {
  const converter = new UniswapConverter({ client: fakeClient(), chainId: 84532, swapper: SWAPPER });
  await assert.rejects(
    () => converter.convert({ amountInRaw: '1000' }),
    (err) => {
      assert.ok(err instanceof SwapNotExecuted);
      assert.equal(err.quote.output.amount, '3123456');
      assert.equal(err.swapTransaction.to, '0xRouter');
      return true;
    },
  );
  assert.equal(converter.conversions.length, 0); // nothing recorded as converted
});

test('converter will not fake the UniswapX order flow', async () => {
  const converter = new UniswapConverter({
    client: fakeClient({ routing: 'DUTCH_V3' }), chainId: 8453,
    executor: { address: SWAPPER, async send() { throw new Error('must not be called'); } },
  });
  await assert.rejects(
    () => converter.convert({ amountInRaw: '1000' }),
    (err) => err instanceof SwapNotExecuted && /\/order flow/.test(err.message),
  );
});

test('desk-shaped convert needs an operator tranche, then uses it', async () => {
  const noTranche = new UniswapConverter({ client: fakeClient(), chainId: 8453, swapper: SWAPPER });
  await assert.rejects(
    () => noTranche.convert({ assetIn: 'HBAR', amountIn: 175000, assetOut: 'POOL' }),
    (err) => err instanceof NotConfigured && /UNISWAP_TRANCHE_AMOUNT_RAW/.test(err.message),
  );

  const sent = [];
  const withTranche = new UniswapConverter({
    client: fakeClient(), chainId: 8453, trancheAmountRaw: '500000000000000',
    executor: { address: SWAPPER, async send(tx) { sent.push(tx); return { txHash: '0xt' }; } },
  });
  const result = await withTranche.convert({ assetIn: 'HBAR', amountIn: 175000, assetOut: 'POOL' });
  assert.equal(result.txRef, '0xt');
  const record = withTranche.conversions[0];
  assert.equal(record.amountInRaw, '500000000000000'); // the bridged tranche, not the tinybar figure
  assert.equal(record.amountIn, 175000); // desk-side denomination kept for the audit trail
});

test('createConverter: mock by default; uniswap without a key is a hard stop', () => {
  assert.ok(createConverter({}) instanceof MockConverter);
  assert.ok(createConverter({ converterMode: 'mock' }) instanceof MockConverter);
  assert.throws(
    () => createConverter({ converterMode: 'uniswap' }),
    (err) => err instanceof NotConfigured && /UNISWAP_API_KEY/.test(err.message) && /401/.test(err.message),
  );
  const withKey = createConverter({ converterMode: 'uniswap', uniswapApiKey: 'k', uniswapChainId: 84532 });
  assert.ok(withKey instanceof UniswapConverter);
  assert.equal(withKey.chainId, 84532);
  assert.equal(withKey.tokenOut, UNISWAP_CHAINS[84532].usdc); // Base Sepolia USDC default
});
