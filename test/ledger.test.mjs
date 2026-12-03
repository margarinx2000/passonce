import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledgerEntry, summarizeLedger, MemoryLedgerLog } from '../src/ledger.mjs';
import { fetchHcsLedger, fetchHcsVerdicts } from '../src/hcsread.mjs';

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
