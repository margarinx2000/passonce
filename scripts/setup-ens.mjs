// BerkasBenar ENS setup on Sepolia — the Day-2 gate.
//
//   node scripts/setup-ens.mjs [--seed-careful=A,F] [--seed-sloppy=A,F]
//
// One-time (idempotent) registration and publication, signed by the
// throwaway ENS owner wallet from .env (ENS_OWNER_PRIVATE_KEY):
//   1. register the desk's name (ENS_DESK_NAME, default berkasbenar.eth)
//      through the Sepolia registrar controller (commit -> wait -> register);
//   2. create the filer subnames careful.<desk> and sloppy.<desk>;
//   3. publish the desk's rules as text records on the desk name:
//      berkasbenar.checklist-hash / berkasbenar.fee-schedule /
//      berkasbenar.hcs-topic / berkasbenar.pool-token;
//   4. initialise each filer's first-pass record (berkasbenar.attempts /
//      berkasbenar.first-passes) if absent — registration is what makes a
//      filer priceable at all; the desk refuses unregistered filers.
//   5. read everything back and run the same assertDeskRules check the
//      server runs at boot.
// Exits 2 with a precise message when the wallet cannot pay (no Sepolia
// ETH): registration is never faked or half-reported.
import { loadEnv } from '../src/config.mjs';
import { createEnsClient, SEPOLIA_ENS } from '../src/ens.mjs';
import { EnsTierStore, FILER_TEXT_KEYS, DESK_TEXT_KEYS } from '../src/tiers.mjs';
import { checklistHash } from '../src/checklist.mjs';
import { FEE_SCHEDULE } from '../src/fees.mjs';

const env = loadEnv();
if (!env.ensOwnerPrivateKey) throw new Error('ENS_OWNER_PRIVATE_KEY missing from .env');

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)=(.*)$/);
    return m ? [m[1], m[2]] : [a.replace(/^--/, ''), true];
  }),
);
const parseSeed = (v) => {
  if (v === undefined) return null;
  const [attempts, firstPasses] = String(v).split(',').map(Number);
  if (!Number.isInteger(attempts) || !Number.isInteger(firstPasses)) {
    throw new Error(`bad seed "${v}", expected "attempts,firstPasses"`);
  }
  return { attempts, firstPasses };
};

const client = createEnsClient({ rpcUrl: env.ensRpcUrl, privateKey: env.ensOwnerPrivateKey });
const deskName = env.ensDeskName;
const label = deskName.replace(/\.eth$/, '');
const owner = client.account.address;
console.log(`ENS owner wallet: ${owner}`);
console.log(`desk name: ${deskName}, registry ${SEPOLIA_ENS.registry}`);

// --- funds gate -------------------------------------------------------------
const ONE_YEAR = 31_536_000;
const balance = await client.balance();
const price = (await client.available(label)) ? await client.rentPriceWei(label, ONE_YEAR) : 0n;
const gasBuffer = 10_000_000_000_000_000n; // 0.01 ETH for the ~12 setup transactions
console.log(`wallet balance: ${balance} wei, 1y rent: ${price} wei`);
if (balance < price + gasBuffer) {
  console.error(
    `BLOCKED: wallet ${owner} holds ${balance} wei on Sepolia but needs at least ` +
      `${price + gasBuffer} wei (rent ${price} + ~0.01 ETH gas buffer). ` +
      'Fund it from a Sepolia faucet and re-run. Nothing was registered.',
  );
  process.exit(2);
}

// --- 1. register the desk name ----------------------------------------------
const currentOwner = await client.ownerOf(deskName);
if (currentOwner === owner) {
  console.log(`${deskName} already owned by the ENS wallet, skipping registration`);
} else if (currentOwner) {
  throw new Error(`${deskName} is owned by ${currentOwner}, not by the ENS wallet ${owner}`);
} else {
  if (!(await client.available(label))) throw new Error(`${label}.eth is not available`);
  const secret = `0x${Buffer.from(`berkasbenar-${Date.now()}`).toString('hex').padEnd(64, '0').slice(0, 64)}`;
  const reg = await client.registerEthName(label, { durationSec: ONE_YEAR, secret });
  console.log(`registered ${deskName}: commit ${reg.commitTx}, register ${reg.registerTx}, rent ${reg.priceWei} wei`);
}
if (!(await client.resolverFor(deskName))) {
  const tx = await client.setResolver(deskName);
  console.log(`set resolver on ${deskName}: ${tx}`);
}

// --- 2. filer subnames --------------------------------------------------------
const filerLabels = [...new Set(Object.values(env.ensFilerLabels))];
for (const filerLabel of filerLabels) {
  const sub = `${filerLabel}.${deskName}`;
  const subOwner = await client.ownerOf(sub);
  if (subOwner === owner) {
    console.log(`${sub} already exists`);
  } else if (subOwner) {
    throw new Error(`${sub} is owned by ${subOwner}, not by the ENS wallet`);
  } else {
    const tx = await client.createSubname(deskName, filerLabel);
    console.log(`created subname ${sub}: ${tx}`);
  }
}

// --- 3. publish the desk rules -------------------------------------------------
const rulesTx = await client.setTexts(deskName, [
  [DESK_TEXT_KEYS.checklistHash, checklistHash()],
  [DESK_TEXT_KEYS.feeSchedule, JSON.stringify(FEE_SCHEDULE)],
  [DESK_TEXT_KEYS.hcsTopic, env.hcsTopicId],
  [DESK_TEXT_KEYS.poolToken, FEE_SCHEDULE.asset],
]);
console.log(`published desk rules on ${deskName}: ${rulesTx}`);

// --- 4. initialise filer records ------------------------------------------------
const seeds = {
  careful: parseSeed(args['seed-careful']),
  sloppy: parseSeed(args['seed-sloppy']),
};
for (const filerLabel of filerLabels) {
  const sub = `${filerLabel}.${deskName}`;
  const seed = seeds[filerLabel];
  const existing = await client.readText(sub, FILER_TEXT_KEYS.attempts);
  if (existing !== null && !seed) {
    console.log(`${sub} record already initialised (attempts=${existing}), leaving it`);
    continue;
  }
  const init = seed ?? { attempts: 0, firstPasses: 0 };
  const tx = await client.setTexts(sub, [
    [FILER_TEXT_KEYS.attempts, String(init.attempts)],
    [FILER_TEXT_KEYS.firstPasses, String(init.firstPasses)],
  ]);
  console.log(`initialised ${sub} record to attempts=${init.attempts}, first-passes=${init.firstPasses}: ${tx}`);
}

// --- 5. read back + boot check ---------------------------------------------------
const store = new EnsTierStore({
  deskEnsName: deskName,
  filerNameFor: (filerId) => {
    const l = env.ensFilerLabels[filerId];
    if (!l) throw new Error(`no ENS subname for filer ${filerId}`);
    return `${l}.${deskName}`;
  },
  client,
  knownFilerIds: Object.keys(env.ensFilerLabels),
});
const rules = await store.assertDeskRules({ checklistHash: checklistHash(), feeSchedule: FEE_SCHEDULE });
console.log(`desk rules verified from ENS: checklist ${rules.checklistHash.slice(0, 12)}…, topic ${rules.hcsTopic}, pool token ${rules.poolToken}`);
for (const [filerId, record] of Object.entries(await store.allRecords())) {
  console.log(`filer ${filerId} (${env.ensFilerLabels[filerId]}.${deskName}): attempts ${record.attempts}, first passes ${record.firstPasses}`);
}
console.log('ENS SETUP OK');
