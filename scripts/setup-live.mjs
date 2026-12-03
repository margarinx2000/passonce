// BerkasBenar live-gate setup — run once against Hedera testnet.
//
//   node scripts/setup-live.mjs
//
// Using the desk account from .env (DESK_ACCOUNT_ID / DESK_PRIVATE_KEY):
//   1. creates two ECDSA filer accounts (careful + sloppy), each funded
//      with 10 testnet HBAR out of the desk account;
//   2. creates the HCS verdict-log topic with the desk as operator;
//   3. writes FILER_CAREFUL_*, FILER_SLOPPY_* and HCS_TOPIC_ID back into
//      .env (mode 600, gitignored). Private keys are written ONLY there
//      and are never printed.
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';
import {
  Client,
  PrivateKey,
  AccountCreateTransaction,
  TopicCreateTransaction,
  Hbar,
} from '@hiero-ledger/sdk';
import { loadEnv } from '../src/config.mjs';
import { parsePrivateKey } from '../src/keys.mjs';

const ENV_PATH = new URL('../.env', import.meta.url).pathname;
const FILER_FUNDING_HBAR = 10;

const env = loadEnv();
if (!env.deskAccountId || !env.deskPrivateKey) {
  throw new Error('DESK_ACCOUNT_ID / DESK_PRIVATE_KEY missing from .env');
}

const client = Client.forTestnet().setOperator(
  env.deskAccountId,
  parsePrivateKey(env.deskPrivateKey),
);

// SDK 2.90 removed AccountBalanceQuery; balances come from the mirror node.
async function balanceOf(accountId) {
  const res = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts/${accountId}`);
  if (!res.ok) throw new Error(`mirror node balance for ${accountId} -> ${res.status}`);
  const j = await res.json();
  return `${Hbar.fromTinybars(j.balance.balance).toString()} (${j.balance.balance} tinybar)`;
}

console.log(`desk: ${env.deskAccountId}`);
console.log(`desk balance before: ${await balanceOf(env.deskAccountId)}`);

async function createFiler(label) {
  const key = PrivateKey.generateECDSA();
  const tx = await new AccountCreateTransaction()
    .setKey(key.publicKey)
    .setInitialBalance(new Hbar(FILER_FUNDING_HBAR))
    .execute(client);
  const receipt = await tx.getReceipt(client);
  const accountId = receipt.accountId.toString();
  console.log(`${label} filer created: ${accountId} (create tx ${tx.transactionId.toString()})`);
  console.log(`${label} balance: ${await balanceOf(accountId)}`);
  return { accountId, privateKey: key.toString() };
}

const careful = await createFiler('careful');
const sloppy = await createFiler('sloppy');

const topicTx = await new TopicCreateTransaction()
  .setTopicMemo('BerkasBenar public verdict log (ETHGlobal Agentic Markets)')
  .execute(client);
const topicReceipt = await topicTx.getReceipt(client);
const topicId = topicReceipt.topicId.toString();
console.log(`HCS topic created: ${topicId} (create tx ${topicTx.transactionId.toString()})`);

console.log(`desk balance after: ${await balanceOf(env.deskAccountId)}`);

// Write results back into .env, preserving existing lines. Keys by name:
// FILER_CAREFUL_ACCOUNT_ID / FILER_CAREFUL_PRIVATE_KEY,
// FILER_SLOPPY_ACCOUNT_ID / FILER_SLOPPY_PRIVATE_KEY, HCS_TOPIC_ID.
const updates = new Map([
  ['FILER_CAREFUL_ACCOUNT_ID', careful.accountId],
  ['FILER_CAREFUL_PRIVATE_KEY', careful.privateKey],
  ['FILER_SLOPPY_ACCOUNT_ID', sloppy.accountId],
  ['FILER_SLOPPY_PRIVATE_KEY', sloppy.privateKey],
  ['HCS_TOPIC_ID', topicId],
]);
const seen = new Set();
const lines = readFileSync(ENV_PATH, 'utf8')
  .split('\n')
  .map((line) => {
    const m = line.match(/^([A-Z0-9_]+)=/);
    if (m && updates.has(m[1])) {
      seen.add(m[1]);
      return `${m[1]}=${updates.get(m[1])}`;
    }
    return line;
  });
for (const [k, v] of updates) {
  if (!seen.has(k)) lines.push(`${k}=${v}`);
}
writeFileSync(ENV_PATH, lines.join('\n'), { mode: 0o600 });
chmodSync(ENV_PATH, 0o600);
console.log('.env updated (filer accounts + HCS_TOPIC_ID), mode 600 kept.');

client.close();
