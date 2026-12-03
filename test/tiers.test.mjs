import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EnsTierStore,
  EnsRecordMissing,
  FILER_TEXT_KEYS,
  DESK_TEXT_KEYS,
} from '../src/tiers.mjs';
import { checklistHash } from '../src/checklist.mjs';
import { FEE_SCHEDULE } from '../src/fees.mjs';

const DESK_NAME = 'berkasbenar.eth';
const CAREFUL = '0.0.1111';
const SLOPPY = '0.0.2222';

/** In-memory stand-in for the viem ENS client (src/ens.mjs). */
function fakeEnsClient(seed = {}) {
  const texts = new Map(Object.entries(seed));
  const writes = [];
  return {
    texts,
    writes,
    async readText(name, key) {
      return texts.get(`${name}|${key}`) ?? null;
    },
    async setText(name, key, value) {
      texts.set(`${name}|${key}`, value);
      writes.push([name, key, value]);
      return '0xfaketx';
    },
    async setTexts(name, entries) {
      for (const [key, value] of entries) {
        texts.set(`${name}|${key}`, value);
        writes.push([name, key, value]);
      }
      return '0xfaketx';
    },
  };
}

const filerNameFor = (filerId) =>
  ({ [CAREFUL]: `careful.${DESK_NAME}`, [SLOPPY]: `sloppy.${DESK_NAME}` })[filerId] ??
  (() => {
    throw new Error(`no ENS subname for filer ${filerId}`);
  })();

function storeWith(client) {
  return new EnsTierStore({
    deskEnsName: DESK_NAME,
    filerNameFor,
    client,
    knownFilerIds: [CAREFUL, SLOPPY],
  });
}

const seedRecord = (name, attempts, firstPasses) => ({
  [`${name}|${FILER_TEXT_KEYS.attempts}`]: String(attempts),
  [`${name}|${FILER_TEXT_KEYS.firstPasses}`]: String(firstPasses),
});

const seedDeskRules = () => ({
  [`${DESK_NAME}|${DESK_TEXT_KEYS.checklistHash}`]: checklistHash(),
  [`${DESK_NAME}|${DESK_TEXT_KEYS.feeSchedule}`]: JSON.stringify(FEE_SCHEDULE),
  [`${DESK_NAME}|${DESK_TEXT_KEYS.hcsTopic}`]: '0.0.11710053',
  [`${DESK_NAME}|${DESK_TEXT_KEYS.poolToken}`]: '0.0.0',
});

test('ENS store reads the filer record from text records', async () => {
  const store = storeWith(fakeEnsClient(seedRecord(`careful.${DESK_NAME}`, 7, 6)));
  assert.deepEqual(await store.getRecord(CAREFUL), { attempts: 7, firstPasses: 6 });
});

test('ENS store refuses to price a filer with no ENS record', async () => {
  const store = storeWith(fakeEnsClient({}));
  await assert.rejects(() => store.getRecord(CAREFUL), EnsRecordMissing);
});

test('ENS store refuses when only one of the two counters is set', async () => {
  const client = fakeEnsClient({ [`careful.${DESK_NAME}|${FILER_TEXT_KEYS.attempts}`]: '3' });
  const store = storeWith(client);
  await assert.rejects(() => store.getRecord(CAREFUL), EnsRecordMissing);
});

test('ENS store refuses a malformed counter instead of guessing', async () => {
  const store = storeWith(fakeEnsClient(seedRecord(`careful.${DESK_NAME}`, 'seven', 6)));
  await assert.rejects(() => store.getRecord(CAREFUL), EnsRecordMissing);
});

test('recordAttempt writes both counters back to ENS', async () => {
  const client = fakeEnsClient(seedRecord(`careful.${DESK_NAME}`, 2, 2));
  const store = storeWith(client);
  const after = await store.recordAttempt(CAREFUL, { firstPass: true });
  assert.deepEqual(after, { attempts: 3, firstPasses: 3 });
  assert.equal(client.texts.get(`careful.${DESK_NAME}|${FILER_TEXT_KEYS.attempts}`), '3');
  assert.equal(client.texts.get(`careful.${DESK_NAME}|${FILER_TEXT_KEYS.firstPasses}`), '3');

  const after2 = await store.recordAttempt(CAREFUL, { firstPass: false });
  assert.deepEqual(after2, { attempts: 4, firstPasses: 3 });
});

test('allRecords lists only filers that actually have an ENS record', async () => {
  const store = storeWith(fakeEnsClient(seedRecord(`careful.${DESK_NAME}`, 1, 1)));
  const all = await store.allRecords();
  assert.deepEqual(Object.keys(all), [CAREFUL]);
  assert.deepEqual(all[CAREFUL], { attempts: 1, firstPasses: 1 });
});

test('desk rules are read from the desk ENS name', async () => {
  const store = storeWith(fakeEnsClient(seedDeskRules()));
  const rules = await store.getDeskRules();
  assert.equal(rules.checklistHash, checklistHash());
  assert.equal(rules.feeSchedule.baseTinybar, FEE_SCHEDULE.baseTinybar);
  assert.equal(rules.hcsTopic, '0.0.11710053');
  assert.equal(rules.poolToken, '0.0.0');
});

test('desk rules check fails loudly when a rule record is missing', async () => {
  const seed = seedDeskRules();
  delete seed[`${DESK_NAME}|${DESK_TEXT_KEYS.hcsTopic}`];
  const store = storeWith(fakeEnsClient(seed));
  await assert.rejects(
    () => store.assertDeskRules({ checklistHash: checklistHash(), feeSchedule: FEE_SCHEDULE }),
    EnsRecordMissing,
  );
});

test('desk rules check passes when ENS matches the running code', async () => {
  const store = storeWith(fakeEnsClient(seedDeskRules()));
  const rules = await store.assertDeskRules({ checklistHash: checklistHash(), feeSchedule: FEE_SCHEDULE });
  assert.equal(rules.hcsTopic, '0.0.11710053');
});

test('desk rules check refuses a stale checklist hash on ENS', async () => {
  const seed = seedDeskRules();
  seed[`${DESK_NAME}|${DESK_TEXT_KEYS.checklistHash}`] = 'deadbeef'.repeat(8);
  const store = storeWith(fakeEnsClient(seed));
  await assert.rejects(
    () => store.assertDeskRules({ checklistHash: checklistHash(), feeSchedule: FEE_SCHEDULE }),
    /checklist hash mismatch/,
  );
});

test('desk rules check refuses a tampered fee schedule on ENS', async () => {
  const seed = seedDeskRules();
  seed[`${DESK_NAME}|${DESK_TEXT_KEYS.feeSchedule}`] = JSON.stringify({ ...FEE_SCHEDULE, baseTinybar: 1 });
  const store = storeWith(fakeEnsClient(seed));
  await assert.rejects(
    () => store.assertDeskRules({ checklistHash: checklistHash(), feeSchedule: FEE_SCHEDULE }),
    /fee schedule mismatch/,
  );
});
