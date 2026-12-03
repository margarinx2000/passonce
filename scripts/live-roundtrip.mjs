// BerkasBenar live gate, step 1 — ONE real Blocky402 x402 round trip.
//
//   node scripts/live-roundtrip.mjs
//
// The desk runs with the live HttpFacilitator (Blocky402, hedera:testnet)
// but in-memory verdict log + mock payout, so this isolates the payment
// leg: the careful filer pays the desk's x402-gated endpoint for one clean
// application, and the facilitator's /verify + /settle must succeed with a
// real on-chain settlement. The settlement transaction id is printed.
import { loadEnv } from '../src/config.mjs';
import { Desk } from '../src/desk.mjs';
import { HttpFacilitator } from '../src/facilitator.mjs';
import { MemoryVerdictLog } from '../src/verdictlog.mjs';
import { MockPayout } from '../src/payout.mjs';
import { MemoryTierStore } from '../src/tiers.mjs';
import { MockConverter } from '../src/swap.mjs';
import { createDeskServer } from '../src/server.mjs';
import { FilerAgent } from '../src/filer.mjs';
import { carefulApplication } from '../src/profiles.mjs';

const env = loadEnv();
const filerId = process.env.FILER_CAREFUL_ACCOUNT_ID;
const filerKey = process.env.FILER_CAREFUL_PRIVATE_KEY;
if (!filerId || !filerKey) throw new Error('FILER_CAREFUL_* missing from .env (run scripts/setup-live.mjs first)');

const facilitator = new HttpFacilitator({ baseUrl: env.facilitatorUrl });
console.log(`facilitator: ${env.facilitatorUrl}`);
console.log(`fee payer (live from /supported): ${await facilitator.feePayer()}`);

const desk = new Desk({
  name: env.deskName,
  accountId: env.deskAccountId,
  facilitator,
  verdictLog: new MemoryVerdictLog(),
  payout: new MockPayout(),
  tierStore: new MemoryTierStore(),
  converter: new MockConverter(),
  initialPoolTinybar: 10_000_000,
});

const server = createDeskServer(desk);
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://localhost:${server.address().port}`;
console.log(`desk listening at ${base}, desk account ${env.deskAccountId}`);

const careful = new FilerAgent({ name: 'careful', accountId: filerId, privateKey: filerKey });
const r = await careful.submitApplication(base, carefulApplication());
console.log(`HTTP status: ${r.status}`);
console.log(`verdict: ${r.verdict?.verdict}`);
console.log(`PAYMENT-RESPONSE: ${JSON.stringify(r.paymentResponse)}`);

server.close();
if (r.status !== 200 || r.paymentResponse?.success !== true || !r.paymentResponse?.transaction) {
  console.error('LIVE ROUND TRIP FAILED');
  process.exit(1);
}
console.log(`SETTLEMENT TX: ${r.paymentResponse.transaction}`);
console.log('LIVE ROUND TRIP OK: Blocky402 /verify + /settle succeeded with a real testnet payment.');
