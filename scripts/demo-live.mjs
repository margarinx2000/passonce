// BerkasBenar demo spine on LIVE Hedera testnet — the Day-1 gate run.
//
//   node scripts/demo-live.mjs
//
// Same spine as scripts/demo.mjs, but every leg is real:
//   - desk built from .env via buildDeskFromEnv(): HttpFacilitator
//     (Blocky402), HcsVerdictLog on the live topic, HederaPayout paying
//     real testnet HBAR from the desk account;
//   - the real filer accounts from .env (created by scripts/setup-live.mjs)
//     pay real metered fees through the facilitator.
//   1. sloppy filer, messy application -> rejected, 5 items named, fee paid;
//   2. sloppy filer, fixed resubmission -> accepted, NO bounty, watched tier;
//   3. careful filer, clean application -> first-pass accept, bounty paid
//      on-chain from the desk account;
//   4. desk converts half the collected fees into the pool (mock converter;
//      the Uniswap leg is Day 3).
// Every settlement / payout / HCS reference is printed for the build log.
import { loadEnv } from '../src/config.mjs';
import { buildDeskFromEnv, createDeskServer } from '../src/server.mjs';
import { FilerAgent } from '../src/filer.mjs';
import { carefulApplication, sloppyApplication, fixedSloppyApplication } from '../src/profiles.mjs';

const env = loadEnv();
const CAREFUL = process.env.FILER_CAREFUL_ACCOUNT_ID;
const CAREFUL_KEY = process.env.FILER_CAREFUL_PRIVATE_KEY;
const SLOPPY = process.env.FILER_SLOPPY_ACCOUNT_ID;
const SLOPPY_KEY = process.env.FILER_SLOPPY_PRIVATE_KEY;
if (!CAREFUL || !CAREFUL_KEY || !SLOPPY || !SLOPPY_KEY) {
  throw new Error('FILER_* missing from .env (run scripts/setup-live.mjs first)');
}
if (env.facilitatorMode !== 'http' || env.payoutMode !== 'hedera' || !env.hcsTopicId) {
  throw new Error('live flags not set in .env: need FACILITATOR_MODE=http, PAYOUT_MODE=hedera, HCS_TOPIC_ID');
}

const desk = buildDeskFromEnv(env);
const server = createDeskServer(desk);
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://localhost:${server.address().port}`;
console.log(`desk listening at ${base}`);
console.log(`desk account ${env.deskAccountId}, HCS topic ${env.hcsTopicId}\n`);

const careful = new FilerAgent({ name: 'careful', accountId: CAREFUL, privateKey: CAREFUL_KEY });
const sloppy = new FilerAgent({ name: 'sloppy', accountId: SLOPPY, privateKey: SLOPPY_KEY });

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
expect(/^hcs:/.test(r1.verdict.logRef), `verdict written to HCS (${r1.verdict.logRef})`);

// 2. Sloppy fixes the draft and resubmits the same application id.
const r2 = await sloppy.submitApplication(base, fixedSloppyApplication());
show('2. sloppy filer, fixed resubmission', r2.verdict);
expect(r2.verdict.verdict === 'accepted', 'fixed resubmission accepted');
expect(r2.verdict.firstSubmission === false, 'resubmission is not a first submission');
expect(r2.verdict.bounty === null, 'no bounty for a non-first-pass acceptance');
expect(r2.verdict.fee.totalTinybar === 150_000, 'watched tier repricing: 150,000 tinybar');

// 3. Careful filer submits a clean application, first try.
const r3 = await careful.submitApplication(base, carefulApplication());
show('3. careful filer, clean first submission', r3.verdict);
expect(r3.verdict.verdict === 'accepted-first-pass', 'careful application accepted on first pass');
expect(r3.verdict.bounty?.amountTinybar === 5_000_000, 'first-pass bounty paid: 5,000,000 tinybar (0.05 HBAR)');
expect(r3.paymentResponse?.success === true, 'PAYMENT-RESPONSE header reports a successful settlement');

// 4. Desk converts a tranche of fees into the bounty pool (mock converter).
const topUp = await desk.topUpPool();
console.log(`--- 4. fee conversion: ${topUp.amountOut} tinybar into the pool via ${topUp.txRef}`);

// Directory / rejection wall (verdicts mirrored from the HCS log writes).
const directory = await desk.directory();
console.log('--- directory');
for (const f of directory.filers) {
  console.log(`    filer ${f.filerId}: attempts ${f.attempts}, first passes ${f.firstPasses}, tier ${f.tier}`);
}
console.log(`    fees collected: ${directory.desk.feesCollectedTinybar} tinybar, bounties paid: ${directory.desk.bountiesPaidTinybar} tinybar, pool: ${directory.desk.poolTinybar} tinybar`);
console.log(`    verdict wall entries: ${directory.verdicts.length}`);
expect(directory.verdicts.length === 3, 'all three verdicts are on the public wall');

server.close();
console.log(failures === 0 ? '\nLIVE DEMO OK: full spine verified on Hedera testnet.' : `\nLIVE DEMO FAILED: ${failures} expectation(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
