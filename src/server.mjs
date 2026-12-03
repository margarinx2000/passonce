import { createServer } from 'node:http';
import { loadEnv } from './config.mjs';
import { Desk } from './desk.mjs';
import { HttpFacilitator, MockFacilitator } from './facilitator.mjs';
import { createVerdictLog } from './verdictlog.mjs';
import { createLedgerLog } from './ledger.mjs';
import { createPayout } from './payout.mjs';
import { MemoryTierStore, EnsTierStore } from './tiers.mjs';
import { createEnsClientForMode } from './ens-factory.mjs';
import { createConverter } from './swap.mjs';
import { renderDirectoryHtml } from './directory.mjs';
import { fetchHcsVerdicts, fetchHcsLedger } from './hcsread.mjs';
import { publishedChecklist, checklistHash } from './checklist.mjs';
import { FEE_SCHEDULE } from './fees.mjs';

/**
 * Desk HTTP service.
 *
 *   GET  /            directory — HTML page for browsers (Accept:
 *                     text/html), JSON otherwise. The page's verdict wall
 *                     is read live from the HCS topic via the mirror node
 *                     when the desk logs to HCS.
 *   GET  /api/directory  the directory as JSON, always.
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

/**
 * Build the tier store for the configured mode. TIER_MODE=ens is the
 * product form: filer records and the desk's own rules live on ENS
 * (Sepolia). A filer id with no configured subname label, or a missing ENS
 * owner key, fails loudly here rather than degrading to local state.
 */
export function buildTierStoreFromEnv(env) {
  if (env.tierMode !== 'ens') return new MemoryTierStore();
  if (!env.ensOwnerPrivateKey) {
    throw new Error('TIER_MODE=ens but ENS_OWNER_PRIVATE_KEY is not set in .env');
  }
  const client = createEnsClientForMode({
    mode: env.ensMode, rpcUrl: env.ensRpcUrl, privateKey: env.ensOwnerPrivateKey,
  });
  const filerNameFor = (filerId) => {
    const label = env.ensFilerLabels[filerId];
    if (!label) {
      throw new Error(`no ENS subname configured for filer ${filerId} (see ENS filer labels in config.mjs)`);
    }
    return `${label}.${env.ensDeskName}`;
  };
  return new EnsTierStore({
    deskEnsName: env.ensDeskName,
    filerNameFor,
    client,
    knownFilerIds: Object.keys(env.ensFilerLabels),
  });
}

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
    // The revenue/cost ledger shares the verdict topic when one is
    // configured (entries carry type 'ledger'), in-memory otherwise.
    ledgerLog: createLedgerLog({
      hcsTopicId: env.hcsTopicId,
      operatorId: env.deskAccountId,
      operatorKey: env.deskPrivateKey,
    }),
    payout: createPayout({ mode: env.payoutMode, accountId: env.deskAccountId, privateKey: env.deskPrivateKey }),
    tierStore: buildTierStoreFromEnv(env),
    converter: createConverter(env),
    initialPoolTinybar: 10_000_000, // desk pre-funds the pool with 0.1 HBAR of float
  });
}

/**
 * In ENS mode the desk must prove, before serving anyone, that the rules
 * published on its ENS name match the code it is running. Throws (loudly)
 * when the records are absent or diverge.
 */
export async function assertEnsDeskRules(desk) {
  if (typeof desk.tierStore.assertDeskRules !== 'function') return null;
  return desk.tierStore.assertDeskRules({ checklistHash: checklistHash(), feeSchedule: FEE_SCHEDULE });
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

export function createDeskServer(desk, { ensDeskName = '' } = {}) {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/api/directory') {
        return sendJson(res, 200, await desk.directory());
      }
      if (req.method === 'GET' && url.pathname === '/') {
        const directory = await desk.directory();
        if (!(req.headers.accept ?? '').includes('text/html')) {
          return sendJson(res, 200, directory);
        }
        // The wall on the page is the chain's own record: read the verdicts
        // back from the HCS topic when the desk logs to one. A mirror-node
        // failure falls back to the desk's local mirror, labelled as such
        // on the page — never silently.
        const hcsTopicId = desk.verdictLog.topicId ?? '';
        let hcsVerdicts;
        let hcsLedger;
        if (hcsTopicId) {
          try {
            hcsVerdicts = await fetchHcsVerdicts(hcsTopicId);
          } catch {
            hcsVerdicts = undefined;
          }
          try {
            hcsLedger = await fetchHcsLedger(hcsTopicId);
          } catch {
            hcsLedger = undefined;
          }
        }
        const html = renderDirectoryHtml({
          directory, hcsVerdicts, hcsLedger, hcsTopicId, ensDeskName,
          generatedAt: new Date().toISOString(),
        });
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(html);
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
  if (env.tierMode === 'ens') {
    // The desk reads its own rules back from its ENS name before serving:
    // absent or mismatched records are a hard stop, not a fallback.
    try {
      const rules = await assertEnsDeskRules(desk);
      console.log(`ENS desk rules verified on ${env.ensDeskName}: checklist ${rules.checklistHash.slice(0, 12)}…, HCS topic ${rules.hcsTopic}, pool token ${rules.poolToken}`);
    } catch (err) {
      console.error(`FATAL: cannot verify desk rules on ENS name ${env.ensDeskName}: ${err.message}`);
      process.exit(1);
    }
  }
  const server = createDeskServer(desk, { ensDeskName: env.tierMode === 'ens' ? env.ensDeskName : '' });
  server.listen(env.port, () => {
    console.log(`BerkasBenar desk "${env.deskName}" listening on http://localhost:${env.port}`);
    console.log(`facilitator mode: ${env.facilitatorMode}, payout mode: ${env.payoutMode}, tier mode: ${env.tierMode}, converter mode: ${env.converterMode}, HCS topic: ${env.hcsTopicId || '(in-memory log)'}`);
  });
}
