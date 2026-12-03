// BerkasBenar demo spine with the ENS tier store ACTIVE — the Day-2 proof.
//
//   node scripts/demo-ens.mjs
//
// Prerequisites: the ENS setup has run (scripts/setup-ens-v2.mjs for the
// ENSv2 deployment this proof targets: desk name registered, desk rules
// published, filer subnames created), and the Day-1 live flags are in
// .env (FACILITATOR_MODE=http, PAYOUT_MODE=hedera, HCS_TOPIC_ID set). This
// script forces TIER_MODE=ens and defaults ENS_MODE=v2, so every price
// the desk quotes is read from ENS on Sepolia while fees, verdicts and
// bounties settle on Hedera testnet:
//
//   0. the desk reads its own rules back from its ENS name and refuses to
//      run if they do not match this code (assertDeskRules);
//   1. the careful filer's record is seeded to {2, 2} on ENS (a filer with
//      two clean filings on its name already), tier "standard";
//   2. sloppy submits a messy application -> rejected, fee at the "new"
//      tier, and its ENS record moves to {1, 0} ("watched");
//   3. careful submits clean -> first-pass bounty at standard pricing, and
//      its ENS record moves to {3, 3}: the tier flips to "trusted";
//   4. careful submits a second clean application -> the ENS-read tier now
//      prices it at HALF the fee and a 1.25x bounty. The repricing between
//      steps 3 and 4 is the visible proof that pricing comes from ENS.
// Every ENS record is read back from Sepolia after each step; every Hedera
// settlement / payout / HCS reference is printed for the build log.
process.env.TIER_MODE = 'ens'; // set before loadEnv(): pre-set env wins over .env
process.env.ENS_MODE = process.env.ENS_MODE || 'v2'; // the live proof runs on ENSv2

import { loadEnv } from '../src/config.mjs';
import { buildDeskFromEnv, createDeskServer, assertEnsDeskRules } from '../src/server.mjs';
import { createEnsClientForMode } from '../src/ens-factory.mjs';
import { FilerAgent } from '../src/filer.mjs';
import { tierForRecord } from '../src/fees.mjs';
import { carefulApplication, sloppyApplication } from '../src/profiles.mjs';
import { FILER_TEXT_KEYS } from '../src/tiers.mjs';

const env = loadEnv();
const CAREFUL = process.env.FILER_CAREFUL_ACCOUNT_ID;
const CAREFUL_KEY = process.env.FILER_CAREFUL_PRIVATE_KEY;
const SLOPPY = process.env.FILER_SLOPPY_ACCOUNT_ID;
const SLOPPY_KEY = process.env.FILER_SLOPPY_PRIVATE_KEY;
if (!CAREFUL || !CAREFUL_KEY || !SLOPPY || !SLOPPY_KEY) {
  throw new Error('FILER_* missing from .env (run scripts/setup-live.mjs first)');
}
if (env.tierMode !== 'ens' || env.facilitatorMode !== 'http' || env.payoutMode !== 'hedera' || !env.hcsTopicId) {
  throw new Error('live flags not set: need TIER_MODE=ens (forced), FACILITATOR_MODE=http, PAYOUT_MODE=hedera, HCS_TOPIC_ID');
}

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

const desk = buildDeskFromEnv(env);
const store = desk.tierStore;
const ensClient = createEnsClientForMode({
  mode: env.ensMode, rpcUrl: env.ensRpcUrl, privateKey: env.ensOwnerPrivateKey,
});
const carefulName = `careful.${env.ensDeskName}`;

// 0. Desk rules come from ENS, and must match this code.
const rules = await assertEnsDeskRules(desk);
console.log(`--- 0. desk rules read from ENS name ${env.ensDeskName}`);
console.log(`    checklist hash: ${rules.checklistHash}`);
console.log(`    fee schedule: base ${rules.feeSchedule.baseTinybar} + ${rules.feeSchedule.perItemTinybar}/item, bounty ${rules.feeSchedule.baseBountyTinybar}`);
console.log(`    HCS topic: ${rules.hcsTopic}, pool token: ${rules.poolToken}`);
expect(rules.hcsTopic === env.hcsTopicId, 'ENS-published HCS topic matches the live verdict log topic');

// 1. Seed the careful filer's ENS record to {2, 2} (registration state for
//    this proof: two prior clean filings on its name).
const seedTx = await ensClient.setTexts(carefulName, [
  [FILER_TEXT_KEYS.attempts, '2'],
  [FILER_TEXT_KEYS.firstPasses, '2'],
]);
const seeded = await store.getRecord(CAREFUL);
console.log(`--- 1. seeded ${carefulName} to {2, 2} via ${seedTx}`);
console.log(`    read back from ENS: attempts ${seeded.attempts}, first passes ${seeded.firstPasses}, tier ${tierForRecord(seeded)}`);
expect(seeded.attempts === 2 && seeded.firstPasses === 2, 'careful record read from ENS is {2, 2}');
expect(tierForRecord(seeded) === 'standard', 'careful starts at the standard tier');

// Sloppy must be registered (setup-ens-v2.mjs); check its record reads from ENS.
const sloppyBefore = await store.getRecord(SLOPPY);
console.log(`    sloppy record from ENS: attempts ${sloppyBefore.attempts}, first passes ${sloppyBefore.firstPasses}, tier ${tierForRecord(sloppyBefore)}`);

const server = createDeskServer(desk);
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://localhost:${server.address().port}`;
console.log(`desk listening at ${base} (tiers from ENS, settlement on Hedera testnet)\n`);

const careful = new FilerAgent({ name: 'careful', accountId: CAREFUL, privateKey: CAREFUL_KEY });
const sloppy = new FilerAgent({ name: 'sloppy', accountId: SLOPPY, privateKey: SLOPPY_KEY });

// 2. Sloppy submits a messy application.
const r1 = await sloppy.submitApplication(base, sloppyApplication());
show('2. sloppy filer, messy application', r1.verdict);
expect(r1.verdict.verdict === 'rejected', 'sloppy application rejected');
expect(r1.verdict.fee.tier === tierForRecord(sloppyBefore), 'sloppy fee priced from its ENS record');
const sloppyAfter = await store.getRecord(SLOPPY);
console.log(`    sloppy ENS record now: attempts ${sloppyAfter.attempts}, first passes ${sloppyAfter.firstPasses}, tier ${tierForRecord(sloppyAfter)}`);
expect(sloppyAfter.attempts === sloppyBefore.attempts + 1 && sloppyAfter.firstPasses === sloppyBefore.firstPasses, 'rejection recorded on ENS');

// 3. Careful submits clean: standard pricing, first-pass bounty.
const r2 = await careful.submitApplication(base, carefulApplication());
show('3. careful filer, clean first submission', r2.verdict);
expect(r2.verdict.verdict === 'accepted-first-pass', 'careful application accepted on first pass');
expect(r2.verdict.fee.totalTinybar === 100_000, 'standard tier fee: 100,000 tinybar');
expect(r2.verdict.bounty?.amountTinybar === 5_000_000, 'standard tier bounty: 5,000,000 tinybar');
const carefulAfter1 = await store.getRecord(CAREFUL);
console.log(`    careful ENS record now: attempts ${carefulAfter1.attempts}, first passes ${carefulAfter1.firstPasses}, tier ${tierForRecord(carefulAfter1)}`);
expect(carefulAfter1.attempts === 3 && carefulAfter1.firstPasses === 3, 'first pass recorded on ENS: {3, 3}');
expect(tierForRecord(carefulAfter1) === 'trusted', 'careful tier flipped to trusted on ENS');

// 4. Careful submits a second clean application: the trusted tier, read
//    from ENS at submission time, halves the fee and raises the bounty.
const r3 = await careful.submitApplication(base, carefulApplication({ applicationId: 'APP-CAREFUL-002' }));
show('4. careful filer, second clean submission (trusted repricing)', r3.verdict);
expect(r3.verdict.verdict === 'accepted-first-pass', 'second careful application accepted on first pass');
expect(r3.verdict.fee.totalTinybar === 50_000, 'trusted tier fee: 50,000 tinybar (half of standard)');
expect(r3.verdict.bounty?.amountTinybar === 6_250_000, 'trusted tier bounty: 6,250,000 tinybar (1.25x)');
const carefulAfter2 = await store.getRecord(CAREFUL);
console.log(`    careful ENS record now: attempts ${carefulAfter2.attempts}, first passes ${carefulAfter2.firstPasses}, tier ${tierForRecord(carefulAfter2)}`);
expect(carefulAfter2.attempts === 4 && carefulAfter2.firstPasses === 4, 'second first pass recorded on ENS: {4, 4}');

// Directory, built from ENS records + the HCS verdict wall.
const directory = await desk.directory();
console.log('--- directory (filers read from ENS)');
for (const f of directory.filers) {
  console.log(`    filer ${f.filerId}: attempts ${f.attempts}, first passes ${f.firstPasses}, tier ${f.tier}`);
}
expect(directory.verdicts.length === 3, 'all three verdicts are on the public wall');

// Revenue & cost ledger: every filing booked its fee income to the same
// public HCS topic; the two first passes booked their bounties and the
// network fees the desk paid for its own inputs.
console.log('--- ledger (written to the same HCS topic)');
for (const { ref, entry } of directory.ledger.entries) {
  console.log(`    ${entry.kind} ${entry.direction} ${entry.amountTinybar} tinybar tx=${entry.txId ?? '-'} (${ref})`);
}
const totals = directory.ledger.totals;
console.log(`    totals: earned ${totals.earnedTinybar}, spent ${totals.spentTinybar}, net ${totals.netTinybar} tinybar`);
const expectedEarned = r1.verdict.fee.totalTinybar + r2.verdict.fee.totalTinybar + r3.verdict.fee.totalTinybar;
expect(directory.ledger.entries.length >= 8, `ledger has entries for all three filings (got ${directory.ledger.entries.length})`);
expect(totals.earnedTinybar === expectedEarned, `ledger earned = the three settled fees (${expectedEarned} tinybar)`);
expect(totals.byKind['bounty-payout'] === 11_250_000, 'ledger booked both bounties: 5,000,000 + 6,250,000 tinybar');
expect(totals.byKind['network-fee'] > 0, 'ledger booked the desk\'s own network fees as costs');

server.close();
console.log(failures === 0 ? '\nENS DEMO OK: pricing proven to come from ENS records on Sepolia, settled on Hedera testnet.' : `\nENS DEMO FAILED: ${failures} expectation(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
