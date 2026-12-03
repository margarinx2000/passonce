import { createServer } from 'node:http';
import { loadEnv } from './config.mjs';
import { Desk } from './desk.mjs';
import { HttpFacilitator, MockFacilitator } from './facilitator.mjs';
import { createVerdictLog } from './verdictlog.mjs';
import { createPayout } from './payout.mjs';
import { MemoryTierStore } from './tiers.mjs';
import { MockConverter } from './swap.mjs';
import { publishedChecklist } from './checklist.mjs';
import { FEE_SCHEDULE } from './fees.mjs';

/**
 * Desk HTTP service.
 *
 *   GET  /            directory (desk rules, filers + tiers, verdict wall)
 *   GET  /checklist   the published checklist + fee schedule
 *   GET  /verdicts    the public verdict log mirror
 *   POST /applications  x402-gated submission. Header: x-filer-id.
 *                     No PAYMENT-SIGNATURE header -> 402 + PAYMENT-REQUIRED.
 *                     With a valid payment -> verdict JSON + PAYMENT-RESPONSE.
 *
 * Modes come from .env (see .env.example): FACILITATOR_MODE=http runs against
 * the live Blocky402 facilitator (the deployed form, once the Day-1 gate
 * provides the desk account). FACILITATOR_MODE=mock runs a local facilitator
 * with an empty key registry — the full local spine is scripts/demo.mjs,
 * which registers the demo filers' keys in-process.
 */

export function buildDeskFromEnv(env) {
  const facilitator =
    env.facilitatorMode === 'http'
      ? new HttpFacilitator({ baseUrl: env.facilitatorUrl })
      : new MockFacilitator({ feePayer: '0.0.7162784', keys: new Map() });
  return new Desk({
    name: env.deskName,
    accountId: env.deskAccountId,
    facilitator,
    verdictLog: createVerdictLog({
      hcsTopicId: env.hcsTopicId,
      operatorId: env.deskAccountId,
      operatorKey: env.deskPrivateKey,
    }),
    payout: createPayout({ mode: env.payoutMode, accountId: env.deskAccountId, privateKey: env.deskPrivateKey }),
    tierStore: new MemoryTierStore(),
    converter: new MockConverter(),
    initialPoolTinybar: 10_000_000, // desk pre-funds the pool with 0.1 HBAR of float
  });
}

const b64 = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
const unb64 = (s) => JSON.parse(Buffer.from(s, 'base64').toString('utf8'));

function sendJson(res, status, obj, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(obj, null, 2));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export function createDeskServer(desk) {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/') {
        return sendJson(res, 200, await desk.directory());
      }
      if (req.method === 'GET' && url.pathname === '/checklist') {
        return sendJson(res, 200, { checklist: publishedChecklist(), feeSchedule: FEE_SCHEDULE });
      }
      if (req.method === 'GET' && url.pathname === '/verdicts') {
        return sendJson(res, 200, desk.verdictLog.entries());
      }
      if (req.method === 'POST' && url.pathname === '/applications') {
        const filerId = req.headers['x-filer-id'];
        if (!filerId) return sendJson(res, 400, { error: 'missing x-filer-id header' });
        const application = JSON.parse((await readBody(req)) || '{}');
        const { requirements } = await desk.quoteFor(filerId);
        const paymentHeader = req.headers['payment-signature'];
        if (!paymentHeader) {
          const required = { x402Version: 2, error: 'payment required', accepts: [requirements] };
          return sendJson(res, 402, required, { 'payment-required': b64(required) });
        }
        let paymentPayload;
        try {
          paymentPayload = unb64(paymentHeader);
        } catch {
          return sendJson(res, 400, { error: 'payment-signature header is not base64 JSON' });
        }
        const result = await desk.submit({ filerId, application, paymentPayload });
        if (!result.ok) {
          const required = {
            x402Version: 2,
            error: `payment ${result.stage} failed: ${result.error}`,
            accepts: [result.requirements],
          };
          return sendJson(res, 402, required, { 'payment-required': b64(required) });
        }
        return sendJson(res, 200, result.verdict, { 'payment-response': b64(result.settlement) });
      }
      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      return sendJson(res, 500, { error: String(err?.message ?? err) });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const env = loadEnv();
  const desk = buildDeskFromEnv(env);
  const server = createDeskServer(desk);
  server.listen(env.port, () => {
    console.log(`BerkasBenar desk "${env.deskName}" listening on http://localhost:${env.port}`);
    console.log(`facilitator mode: ${env.facilitatorMode}, payout mode: ${env.payoutMode}, HCS topic: ${env.hcsTopicId || '(in-memory log)'}`);
  });
}
