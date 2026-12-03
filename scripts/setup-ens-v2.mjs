// BerkasBenar ENS setup on Sepolia ENSv2 — the Day-2 gate, v2 substrate.
//
//   node scripts/setup-ens-v2.mjs [--seed-careful=A,F] [--seed-sloppy=A,F]
//
// The legacy Sepolia deployment cannot register names at all (its
// registrar controller was never authorized on the base registrar — see
// BUILD-LOG.md), so the live ENS leg runs on ENSv2, which is also the
// deployment the ENS prize track names. One-time (idempotent) setup,
// signed by the throwaway ENS owner wallet from .env
// (ENS_OWNER_PRIVATE_KEY):
//   1. register the desk's name (ENS_DESK_NAME, default berkasbenar.eth)
//      through the ENSv2 ETH Registrar (commit -> wait -> register),
//      paid in MockUSDC; the registration deploys/uses the desk's
//      UserRegistry (subnames) and PermissionedResolver (records) proxies
//      and binds them into the name's registry entry;
//   2. create the filer subnames careful.<desk> and sloppy.<desk> in the
//      desk's UserRegistry;
//   3. publish the desk's rules as text records on the desk name:
//      berkasbenar.checklist-hash / berkasbenar.fee-schedule /
//      berkasbenar.hcs-topic / berkasbenar.pool-token;
//   4. initialise each filer's first-pass record (berkasbenar.attempts /
//      berkasbenar.first-passes) if absent — registration is what makes a
//      filer priceable at all; the desk refuses unregistered filers.
//   5. read everything back and run the same assertDeskRules check the
//      server runs at boot.
// Exits 2 with a precise message when the wallet cannot pay the gas (no
// Sepolia ETH): registration is never faked or half-reported. The
// MockUSDC rent is minted from the token's permissionless faucet by the
// client itself, so no separate token funding step exists.
process.env.ENS_MODE = 'v2'; // this script is the v2 setup; say so before loadEnv()

import { loadEnv } from '../src/config.mjs';
import { createEnsV2Client, SEPOLIA_ENS_V2 } from '../src/ens-v2.mjs';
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

const client = createEnsV2Client({ rpcUrl: env.ensRpcUrl, privateKey: env.ensOwnerPrivateKey });
const deskName = env.ensDeskName;
const label = deskName.replace(/\.eth$/, '');
const owner = client.account.address;
console.log(`ENS owner wallet: ${owner}`);
console.log(`desk name: ${deskName}, ETH registry ${SEPOLIA_ENS_V2.ethRegistry}, registrar ${SEPOLIA_ENS_V2.ethRegistrar}`);
const infra = await client.infraAddresses();
console.log(`desk UserRegistry (subnames): ${infra.subregistry}`);
console.log(`desk PermissionedResolver (records): ${infra.resolver}`);

// --- funds gate (gas only; the rent itself is faucet-minted MockUSDC) --------
const ONE_YEAR = 31_536_000;
const balance = await client.balance();
const price = (await client.available(label)) ? await client.rentPriceWei(label, ONE_YEAR) : 0n;
const gasBuffer = 10_000_000_000_000_000n; // 0.01 ETH for the ~12 setup transactions
console.log(`wallet balance: ${balance} wei, 1y rent: ${price} MockUSDC base units, MockUSDC balance: ${await client.paymentBalance()}`);
if (balance < gasBuffer) {
  console.error(
    `BLOCKED: wallet ${owner} holds ${balance} wei on Sepolia but needs at least ` +
      `${gasBuffer} wei of gas headroom for the setup transactions. ` +
      'Fund it from a Sepolia faucet and re-run. Nothing was registered.',
  );
  process.exit(2);
}

// --- 1. register the desk name (deploys infra, mints/approves, commit, register)
const currentOwner = await client.ownerOf(deskName);
if (currentOwner === owner) {
  console.log(`${deskName} already owned by the ENS wallet on ENSv2, skipping registration`);
  const ensured = await client.ensureInfra();
  if (Object.keys(ensured.txs).length) console.log(`infra completed: ${JSON.stringify(ensured.txs)}`);
} else if (currentOwner) {
  throw new Error(`${deskName} is owned by ${currentOwner} on ENSv2, not by the ENS wallet ${owner}`);
} else {
  if (!(await client.available(label))) throw new Error(`${label}.eth is not available on ENSv2`);
  const secret = `0x${Buffer.from(`berkasbenar-v2-${Date.now()}`).toString('hex').padEnd(64, '0').slice(0, 64)}`;
  const reg = await client.registerEthName(label, { durationSec: ONE_YEAR, secret });
  console.log(`registered ${deskName} on ENSv2: commit ${reg.commitTx}, register ${reg.registerTx}, rent ${reg.priceWei} MockUSDC base units`);
  console.log(`infra transactions: ${JSON.stringify(reg.infraTxs)}`);
  console.log(`subregistry ${reg.subregistry}, resolver ${reg.resolver}`);
}
const registeredResolver = await client.resolverFor(deskName);
console.log(`resolver on ${deskName}: ${registeredResolver}`);
if (!registeredResolver) {
  const tx = await client.setResolver(deskName);
  console.log(`set resolver on ${deskName}: ${tx}`);
}

// --- 2. filer subnames ---------------------------------------------------------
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

// --- 3. publish the desk rules ---------------------------------------------------
const rulesTx = await client.setTexts(deskName, [
  [DESK_TEXT_KEYS.checklistHash, checklistHash()],
  [DESK_TEXT_KEYS.feeSchedule, JSON.stringify(FEE_SCHEDULE)],
  [DESK_TEXT_KEYS.hcsTopic, env.hcsTopicId],
  [DESK_TEXT_KEYS.poolToken, FEE_SCHEDULE.asset],
]);
console.log(`published desk rules on ${deskName}: ${rulesTx}`);

// --- 4. initialise filer records ---------------------------------------------------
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

// --- 5. read back + boot check -------------------------------------------------------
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
console.log(`desk rules verified from ENSv2: checklist ${rules.checklistHash.slice(0, 12)}…, topic ${rules.hcsTopic}, pool token ${rules.poolToken}`);
for (const [filerId, record] of Object.entries(await store.allRecords())) {
  console.log(`filer ${filerId} (${env.ensFilerLabels[filerId]}.${deskName}): attempts ${record.attempts}, first passes ${record.firstPasses}`);
}
console.log(`wallet after setup: ${await client.balance()} wei, MockUSDC ${await client.paymentBalance()}`);
console.log('ENS SETUP (v2) OK');
