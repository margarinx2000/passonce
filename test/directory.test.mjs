import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reassembleTopicMessages, fetchHcsVerdicts } from '../src/hcsread.mjs';
import { renderDirectoryHtml, formatHbar, escapeHtml } from '../src/directory.mjs';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

test('unchunked JSON messages pass through in sequence order', () => {
  const out = reassembleTopicMessages([
    { sequence_number: 2, message: b64('{"verdict":"accepted","filerId":"0.0.2"}') },
    { sequence_number: 1, message: b64('{"verdict":"rejected","filerId":"0.0.1"}') },
  ]);
  // Input order is honoured as given; fetchHcsVerdicts requests order=asc.
  assert.equal(out.length, 2);
  assert.equal(out[0].seq, 1); // sorted by seq on the way out
  assert.equal(out[1].payload.filerId, '0.0.2');
});

test('a verdict split across HCS chunks is reassembled byte-exactly', () => {
  const verdict = { verdict: 'rejected', filerId: '0.0.9', failedItems: ['a'.repeat(900), 'b'.repeat(400)] };
  const bytes = Buffer.from(JSON.stringify(verdict), 'utf8');
  const half = Math.ceil(bytes.length / 2);
  // The mirror node returns initial_transaction_id as an OBJECT (the shape
  // seen on the live topic) — grouping must key on its contents.
  const tx = { account_id: '0.0.11682288', nonce: 0, scheduled: false, transaction_valid_start: '1796279240.985321650' };
  const out = reassembleTopicMessages([
    { sequence_number: 7, message: bytes.subarray(0, half).toString('base64'), chunk_info: { initial_transaction_id: tx, number: 1, total: 2 } },
    { sequence_number: 8, message: bytes.subarray(half).toString('base64'), chunk_info: { initial_transaction_id: { ...tx }, number: 2, total: 2 } },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].seq, 7); // seq of the first chunk
  assert.deepEqual(out[0].payload, verdict);
});

test('non-JSON and incomplete chunk groups are skipped, never guessed', () => {
  const out = reassembleTopicMessages([
    { sequence_number: 1, message: b64('not json at all') },
    { sequence_number: 2, message: b64('{"partial"'), chunk_info: { initial_transaction_id: 'tx-x', number: 1, total: 2 } },
  ]);
  assert.equal(out.length, 0);
});

test('fetchHcsVerdicts follows pagination and keeps only verdict-shaped payloads', async () => {
  const verdict = { verdict: 'accepted-first-pass', filerId: '0.0.5', applicationId: 'A1' };
  const pages = {
    first: {
      messages: [
        { sequence_number: 1, message: b64(JSON.stringify(verdict)) },
        { sequence_number: 2, message: b64(JSON.stringify({ unrelated: true })) },
      ],
      links: { next: '/api/v1/topics/0.0.9/messages?sequence_number=gt:2' },
    },
    second: { messages: [], links: { next: null } },
  };
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    return { ok: true, json: async () => (seen.length === 1 ? pages.first : pages.second) };
  };
  const out = await fetchHcsVerdicts('0.0.9', { fetchImpl, mirrorBase: 'https://mirror.example' });
  assert.equal(out.length, 1);
  assert.equal(out[0].verdict.applicationId, 'A1');
  assert.match(seen[0], /order=asc/);
  assert.match(seen[1], /sequence_number=gt:2/);
});

test('formatHbar renders tinybar without float error', () => {
  assert.equal(formatHbar(0), '0');
  assert.equal(formatHbar(100_000), '0.001');
  assert.equal(formatHbar(5_000_000), '0.05');
  assert.equal(formatHbar(10_000_000), '0.1');
  assert.equal(formatHbar(977_46530157), '977.46530157');
});

const sampleDirectory = {
  desk: {
    name: 'berkasbenar-desk',
    accountId: '0.0.11682288',
    checklist: { hash: '70d99485', items: [{ id: 'id-format', label: 'ID format valid' }] },
    feeSchedule: { baseTinybar: 20_000, perItemTinybar: 10_000, baseBountyTinybar: 5_000_000 },
    feesCollectedTinybar: 350_000,
    bountiesPaidTinybar: 11_250_000,
    poolTinybar: 8_900_000,
  },
  filers: [{ filerId: '0.0.11710035', attempts: 4, firstPasses: 4, tier: 'trusted' }],
  verdicts: [{
    seq: 5,
    ref: 'hcs:0.0.11710053:5',
    verdict: {
      filerId: '0.0.11710041', applicationId: 'APP-1', verdict: 'rejected',
      failedItems: ['id-format'], fee: { totalTinybar: 100_000, tier: 'new' },
      bounty: null, settlementTx: '0.0.7162784@1796285316.544342624', at: '2026-12-03T00:00:00.000Z',
    },
  }],
};

test('directory page shows desk, filers, tiers and the verdict wall', () => {
  const html = renderDirectoryHtml({ directory: sampleDirectory, hcsTopicId: '0.0.11710053', ensDeskName: 'berkasbenar.eth' });
  assert.match(html, /BerkasBenar/);
  assert.match(html, /berkasbenar\.eth/);
  assert.match(html, /0\.0\.11682288/);
  assert.match(html, /trusted/);
  assert.match(html, /100%/); // 4/4 first-pass rate
  assert.match(html, /id-format/); // failed item named on the wall
  assert.match(html, /hashscan\.io\/testnet\/transaction\/1796285316\.544342624/);
  assert.match(html, /\/api\/directory/);
});

test('directory page prefers HCS-read verdicts and escapes everything', () => {
  const evil = {
    ...sampleDirectory,
    filers: [{ filerId: '<script>alert(1)</script>', attempts: 1, firstPasses: 0, tier: 'new' }],
  };
  const html = renderDirectoryHtml({
    directory: evil,
    hcsVerdicts: [{ seq: 9, verdict: { filerId: '0.0.1', applicationId: 'A', verdict: 'accepted-first-pass', failedItems: [], fee: { totalTinybar: 50_000, tier: 'trusted' }, bounty: { amountTinybar: 6_250_000, txId: '0.0.11682288@1796285381.746052782' }, settlementTx: '0.0.7162784@1796285379.823149655', at: '2026-12-03T00:00:00.000Z' } }],
    hcsTopicId: '0.0.11710053',
  });
  assert.match(html, /read live from HCS topic/);
  assert.match(html, /0\.0625/); // bounty 6,250,000 tinybar formatted in HBAR
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.equal(escapeHtml(`a&<b>"'`), 'a&amp;&lt;b&gt;&quot;&#39;');
});
