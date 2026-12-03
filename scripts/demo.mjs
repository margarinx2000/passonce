// BerkasBenar demo spine — the whole core loop, locally, no funds.
//
//   node scripts/demo.mjs
//
// Starts the desk over HTTP with a local mock facilitator (which verifies
// filer signatures cryptographically, like the real one does against the
// on-chain key), a mock payout and an in-memory verdict log, then:
//   1. the sloppy filer submits a messy application -> rejected item by item,
//      fee metered per checklist item, verdict on the public wall;
//   2. the sloppy filer resubmits a fixed draft -> accepted, but NO bounty
//      (it was not a first pass);
//   3. the careful filer submits a clean application -> first-pass accept,
//      bounty paid;
//   4. the desk converts a tranche of collected fees into the bounty pool.
//
// With a real Hedera testnet account (Day-1 gate, see BUILD-LOG.md) the same
// spine runs against Blocky402 + HCS + real testnet payouts by switching the
// injected implementations — the desk and filer code does not change.
import { PrivateKey } from '@hiero-ledger/sdk';
import { Desk } from '../src/desk.mjs';
import { MockFacilitator } from '../src/facilitator.mjs';
import { MemoryVerdictLog } from '../src/verdictlog.mjs';
import { MockPayout } from '../src/payout.mjs';
import { MemoryTierStore } from '../src/tiers.mjs';
import { MockConverter } from '../src/swap.mjs';
import { createDeskServer } from '../src/server.mjs';
import { FilerAgent } from '../src/filer.mjs';
import { carefulApplication, sloppyApplication, fixedSloppyApplication } from '../src/profiles.mjs';

const FEE_PAYER = '0.0.7162784'; // Blocky402 testnet fee payer (read live in production)
const DESK_ACCOUNT = '0.0.700001';

const carefulKey = PrivateKey.generateECDSA();
const sloppyKey = PrivateKey.generateECDSA();
const CAREFUL = '0.0.800001';
const SLOPPY = '0.0.800002';

const keys = new Map([
  [CAREFUL, carefulKey.publicKey],
  [SLOPPY, sloppyKey.publicKey],
]);

const desk = new Desk({
  name: 'berkasbenar-desk',
  accountId: DESK_ACCOUNT,
  facilitator: new MockFacilitator({ feePayer: FEE_PAYER, keys }),
  verdictLog: new MemoryVerdictLog(),
  payout: new MockPayout(),
  tierStore: new MemoryTierStore(),
  converter: new MockConverter(),
  initialPoolTinybar: 10_000_000, // desk pre-funds the pool with 0.1 HBAR of float
});

const server = createDeskServer(desk);
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://localhost:${server.address().port}`;
console.log(`desk listening at ${base}\n`);

const careful = new FilerAgent({ name: 'careful', accountId: CAREFUL, privateKey: carefulKey });
const sloppy = new FilerAgent({ name: 'sloppy', accountId: SLOPPY, privateKey: sloppyKey });

let failures = 0;
const expect = (cond, label) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) failures += 1;
};
const show = (title, v) => {
  console.log(`--- ${title}`);
  console.log(`    verdict: ${v.verdict}  fee: ${v.fee.totalTinybar} tinybar (tier ${v.fee.tier})  failed: [${v.failedItems.join(', ')}]`);
  console.log(`    bounty: ${v.bounty ? `${v.bounty.amountTinybar} tinybar via ${v.bounty.txId}` : 'none'}  settlement: ${v.settlementTx}  log: ${v.logRef}`);
};

// 1. Sloppy submits a messy application.
const r1 = await sloppy.submitApplication(base, sloppyApplication());
show('1. sloppy filer, messy application', r1.verdict);
expect(r1.status === 200, 'sloppy submission was processed (paid + judged)');
expect(r1.verdict.verdict === 'rejected', 'sloppy application rejected');
expect(r1.verdict.failedItems.length === 5, `exactly the 5 broken items failed (got ${r1.verdict.failedItems.length})`);
expect(r1.verdict.fee.totalTinybar === 100_000, 'fee metered: 20,000 base + 8 x 10,000 items = 100,000 tinybar');
expect(r1.verdict.bounty === null, 'rejection pays no bounty');

// 2. Sloppy fixes the draft and resubmits the same application id.
const r2 = await sloppy.submitApplication(base, fixedSloppyApplication());
show('2. sloppy filer, fixed resubmission', r2.verdict);
expect(r2.verdict.verdict === 'accepted', 'fixed resubmission accepted');
expect(r2.verdict.firstSubmission === false, 'resubmission is not a first submission');
expect(r2.verdict.bounty === null, 'no bounty for a non-first-pass acceptance');

// 3. Careful filer submits a clean application, first try.
const r3 = await careful.submitApplication(base, carefulApplication());
show('3. careful filer, clean first submission', r3.verdict);
expect(r3.verdict.verdict === 'accepted-first-pass', 'careful application accepted on first pass');
expect(r3.verdict.bounty?.amountTinybar === 5_000_000, 'first-pass bounty paid: 5,000,000 tinybar (0.05 HBAR)');
expect(r3.paymentResponse?.success === true, 'PAYMENT-RESPONSE header reports a successful settlement');

// 4. Desk converts a tranche of fees into the bounty pool.
const topUp = await desk.topUpPool();
console.log(`--- 4. fee conversion: ${topUp.amountOut} tinybar into the pool via ${topUp.txRef}`);

// Directory / rejection wall.
const directory = await desk.directory();
console.log('--- directory');
for (const f of directory.filers) {
  console.log(`    filer ${f.filerId}: attempts ${f.attempts}, first passes ${f.firstPasses}, tier ${f.tier}`);
}
console.log(`    fees collected: ${directory.desk.feesCollectedTinybar} tinybar, bounties paid: ${directory.desk.bountiesPaidTinybar} tinybar, pool: ${directory.desk.poolTinybar} tinybar`);
console.log(`    verdict wall entries: ${directory.verdicts.length}`);
expect(directory.verdicts.length === 3, 'all three verdicts are on the public wall');

server.close();
console.log(failures === 0 ? '\nDEMO OK: full spine verified locally.' : `\nDEMO FAILED: ${failures} expectation(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
