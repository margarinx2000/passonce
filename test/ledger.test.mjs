import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledgerEntry, summarizeLedger, MemoryLedgerLog } from '../src/ledger.mjs';
import { fetchHcsLedger, fetchHcsVerdicts } from '../src/hcsread.mjs';
import { Desk } from '../src/desk.mjs';
import { MemoryVerdictLog } from '../src/verdictlog.mjs';
import { MemoryTierStore } from '../src/tiers.mjs';
import { MockConverter } from '../src/swap.mjs';
import { carefulApplication, sloppyApplication } from '../src/profiles.mjs';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

const entry = (over) => ledgerEntry({
  desk: 'berkasbenar-desk', accountId: '0.0.11682288',
  kind: 'fee-income', direction: 'in', amountTinybar: 100_000, ...over,
});

test('ledgerEntry stamps type and rejects unknown kinds/directions', () => {
  const e = entry({});
  assert.equal(e.type, 'ledger');
  assert.equal(e.counterparty, null);
  assert.ok(e.at);
  assert.throws(() => entry({ kind: 'bribe' }), /unknown ledger kind/);
  assert.throws(() => entry({ direction: 'sideways' }), /unknown ledger direction/);
});

test('summarizeLedger: earned, spent, net; conversions are neither', () => {
  const totals = summarizeLedger([
    entry({ kind: 'fee-income', direction: 'in', amountTinybar: 100_000 }),
    entry({ kind: 'fee-income', direction: 'in', amountTinybar: 50_000 }),
    entry({ kind: 'bounty-payout', direction: 'out', amountTinybar: 5_000_000 }),
    entry({ kind: 'network-fee', direction: 'out', amountTinybar: 10_000 }),
    entry({ kind: 'conversion', direction: 'out', amountTinybar: 75_000 }),
  ]);
  assert.equal(totals.earnedTinybar, 150_000);
  assert.equal(totals.spentTinybar, 5_010_000);
  assert.equal(totals.netTinybar, 150_000 - 5_010_000);
  assert.equal(totals.convertedTinybar, 75_000);
  assert.equal(totals.byKind['fee-income'], 150_000);
  assert.equal(totals.byKind['network-fee'], 10_000);
  assert.deepEqual(summarizeLedger([]), {
    earnedTinybar: 0, spentTinybar: 0, netTinybar: 0, convertedTinybar: 0, byKind: {},
  });
});

test('MemoryLedgerLog appends with sequence numbers and mirrors entries', async () => {
  const log = new MemoryLedgerLog();
  const a = await log.append(entry({}));
  const b = await log.append(entry({ kind: 'bounty-payout', direction: 'out', amountTinybar: 5_000_000 }));
  assert.equal(a.seq, 1);
  assert.equal(b.seq, 2);
  assert.equal(log.entries().length, 2);
  assert.equal(log.entries()[1].entry.kind, 'bounty-payout');
});

test('fetchHcsLedger keeps only ledger payloads; fetchHcsVerdicts only verdicts', async () => {
  const verdict = { verdict: 'rejected', filerId: '0.0.9', applicationId: 'A1' };
  const ledger = entry({ txId: '0.0.7162784@1796285316.544342624' });
  const body = {
    messages: [
      { sequence_number: 1, message: b64(JSON.stringify(verdict)) },
      { sequence_number: 2, message: b64(JSON.stringify(ledger)) },
      { sequence_number: 3, message: b64(JSON.stringify({ unrelated: true })) },
    ],
    links: { next: null },
  };
  const fetchImpl = async () => ({ ok: true, json: async () => body });
  const opts = { fetchImpl, mirrorBase: 'https://mirror.example' };
  const ledgerOut = await fetchHcsLedger('0.0.11710053', opts);
  assert.equal(ledgerOut.length, 1);
  assert.equal(ledgerOut[0].seq, 2);
  assert.equal(ledgerOut[0].entry.kind, 'fee-income');
  const verdictOut = await fetchHcsVerdicts('0.0.11710053', opts);
  assert.equal(verdictOut.length, 1);
  assert.equal(verdictOut[0].verdict.applicationId, 'A1');
});

/** A desk on stub legs whose verdict log and payout report network fees. */
function stubDesk(ledgerLog) {
  return new Desk({
    name: 'berkasbenar-desk',
    accountId: '0.0.11682288',
    facilitator: {
      feePayer: async () => '0.0.7162784',
      verify: async () => ({ isValid: true, payer: '0.0.1' }),
      settle: async () => ({ success: true, transaction: 'stub-settle-tx', network: 'hedera:testnet' }),
    },
    verdictLog: {
      _entries: [],
      async append(verdict) {
        const seq = this._entries.length + 1;
        this._entries.push({ seq, ref: `stub-${seq}`, verdict, at: new Date().toISOString() });
        return { seq, ref: `stub-${seq}`, txId: 'stub-verdict-tx', feeTinybar: 1234 };
      },
      entries() { return [...this._entries]; },
    },
    payout: { pay: async () => ({ txId: 'stub-payout-tx', feeTinybar: 2222 }) },
    tierStore: new MemoryTierStore(),
    converter: new MockConverter(),
    ledgerLog,
    initialPoolTinybar: 10_000_000,
  });
}

test('desk books fee income, bounty, and network fees per filing', async () => {
  const ledgerLog = new MemoryLedgerLog();
  const desk = stubDesk(ledgerLog);

  const rejected = await desk.submit({ filerId: '0.0.800002', application: sloppyApplication(), paymentPayload: {} });
  assert.equal(rejected.ok, true);
  let kinds = ledgerLog.entries().map((s) => s.entry.kind);
  assert.deepEqual(kinds, ['fee-income', 'network-fee']); // settled fee in, verdict publication fee out

  const passed = await desk.submit({ filerId: '0.0.800001', application: carefulApplication(), paymentPayload: {} });
  assert.equal(passed.verdict.verdict, 'accepted-first-pass');
  kinds = ledgerLog.entries().map((s) => s.entry.kind);
  assert.deepEqual(kinds, ['fee-income', 'network-fee', 'fee-income', 'bounty-payout', 'network-fee', 'network-fee']);

  const entries = ledgerLog.entries().map((s) => s.entry);
  assert.equal(entries[0].amountTinybar, 100_000);
  assert.equal(entries[0].txId, 'stub-settle-tx');
  assert.equal(entries[0].counterparty, '0.0.800002');
  assert.equal(entries[3].amountTinybar, 5_000_000);
  assert.equal(entries[3].txId, 'stub-payout-tx');
  assert.equal(entries[4].amountTinybar, 2222); // payout transfer fee
  assert.equal(entries[5].amountTinybar, 1234); // verdict publication fee

  const directory = await desk.directory();
  assert.equal(directory.ledger.totals.earnedTinybar, 200_000);
  assert.equal(directory.ledger.totals.spentTinybar, 5_000_000 + 2222 + 2 * 1234);
  assert.equal(directory.ledger.totals.netTinybar, 200_000 - (5_000_000 + 2222 + 2 * 1234));

  const topUp = await desk.topUpPool(50_000);
  assert.equal(topUp.amountOut, 50_000);
  const last = ledgerLog.entries().at(-1).entry;
  assert.equal(last.kind, 'conversion');
  assert.equal(last.amountTinybar, 50_000);
  // A conversion is a treasury move: totals' spent must not grow.
  const after = await desk.directory();
  assert.equal(after.ledger.totals.spentTinybar, directory.ledger.totals.spentTinybar);
  assert.equal(after.ledger.totals.convertedTinybar, 50_000);
});

test('desk without a ledgerLog books nothing and still runs', async () => {
  const desk = stubDesk(null);
  const res = await desk.submit({ filerId: '0.0.800001', application: carefulApplication(), paymentPayload: {} });
  assert.equal(res.ok, true);
  const directory = await desk.directory();
  assert.deepEqual(directory.ledger.entries, []);
  assert.equal(directory.ledger.totals.earnedTinybar, 0);
});
