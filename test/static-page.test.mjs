import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  keccak256 as viemKeccak,
  toBytes,
  bytesToHex as viemBytesToHex,
  encodeFunctionData,
  parseAbi,
} from 'viem';
import { namehash as viemNamehash, packetToBytes } from 'viem/ens';
import {
  keccak256, utf8, bytesToHex, dnsEncode, namehash, encodeCall, decodeAddress,
  reassembleTopicMessages, summarizeLedger, tierForRecord, formatHbar,
  CHECKLIST_ITEMS,
} from '../docs/directory.js';
import { checklistHash } from '../src/checklist.mjs';
import { registryAbi } from '../src/ens-v2.mjs';

test('keccak256 matches viem on empty, short, and multi-block inputs', () => {
  for (const input of ['', 'berkasbenar', 'a'.repeat(200), 'The quick brown fox jumps over the lazy dog']) {
    assert.equal(
      bytesToHex(keccak256(utf8(input))),
      viemKeccak(toBytes(input)).slice(2), // viemKeccak already returns hex
      `keccak mismatch for ${JSON.stringify(input.slice(0, 24))}`,
    );
  }
  assert.equal(
    bytesToHex(keccak256(new Uint8Array(0))),
    'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470',
  );
});

test('namehash and dnsEncode match viem/ens', () => {
  for (const name of ['berkasbenar.eth', 'careful.berkasbenar.eth', 'sloppy.berkasbenar.eth']) {
    assert.equal(bytesToHex(namehash(name)), viemNamehash(name).slice(2), `namehash ${name}`);
    assert.equal(bytesToHex(dnsEncode(name)), viemBytesToHex(packetToBytes(name)).slice(2), `dns ${name}`);
  }
  assert.equal(bytesToHex(namehash('')), '0'.repeat(64));
});

test('ABI encoder matches viem for the ENSv2 read calls', () => {
  const mine = encodeCall('getResolver(string)', ['string'], ['berkasbenar']);
  const theirs = encodeFunctionData({ abi: registryAbi, functionName: 'getResolver', args: ['berkasbenar'] });
  assert.equal(mine, theirs.toLowerCase());

  const textAbi = parseAbi(['function text(bytes32 node, string key) view returns (string)']);
  const mineText = encodeCall('text(bytes32,string)', ['bytes32', 'string'], [namehash('careful.berkasbenar.eth'), 'berkasbenar.attempts']);
  const theirText = encodeFunctionData({
    abi: textAbi, functionName: 'text',
    args: [viemNamehash('careful.berkasbenar.eth'), 'berkasbenar.attempts'],
  });
  assert.equal(mineText, theirText.toLowerCase());

  const resolveAbi = parseAbi(['function resolve(bytes name, bytes data) view returns (bytes)']);
  const mineResolve = encodeCall('resolve(bytes,bytes)', ['bytes', 'bytes'], [dnsEncode('berkasbenar.eth'), new Uint8Array([1, 2, 3])]);
  const theirResolve = encodeFunctionData({
    abi: resolveAbi, functionName: 'resolve',
    args: [viemBytesToHex(packetToBytes('berkasbenar.eth')), '0x010203'],
  });
  assert.equal(mineResolve, theirResolve.toLowerCase());
});

test('decodeAddress reads the low 20 bytes of a word', () => {
  const word = `0x${'0'.repeat(24)}d4ebcbbdf463c9c45784603db0ddd499bc44a8b4`;
  assert.equal(decodeAddress(word), '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4');
});

test('chunk reassembly in the static page matches the server read side', () => {
  const verdict = { verdict: 'rejected', filerId: '0.0.9', failedItems: ['x'.repeat(700), 'y'.repeat(500)] };
  const bytes = utf8(JSON.stringify(verdict));
  const half = Math.ceil(bytes.length / 2);
  const tx = { account_id: '0.0.11682288', nonce: 0, scheduled: false, transaction_valid_start: '1796285399.547389100' };
  const b64 = (u8) => Buffer.from(u8).toString('base64');
  const out = reassembleTopicMessages([
    { sequence_number: 11, message: b64(bytes.subarray(0, half)), chunk_info: { initial_transaction_id: tx, number: 1, total: 2 } },
    { sequence_number: 12, message: b64(bytes.subarray(half)), chunk_info: { initial_transaction_id: { ...tx }, number: 2, total: 2 } },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].seq, 11);
  assert.deepEqual(out[0].payload, verdict);
});

test('embedded checklist hashes to the desk\'s published checklist hash', () => {
  const canonical = CHECKLIST_ITEMS.map((i) => `${i.id}:${i.label}`).join('\n');
  const digest = createHash('sha256').update(canonical, 'utf8').digest('hex');
  assert.equal(digest, checklistHash());
});

test('ports of tier ladder, ledger summary, and HBAR formatting agree with src', () => {
  assert.equal(tierForRecord({ attempts: 0, firstPasses: 0 }), 'new');
  assert.equal(tierForRecord({ attempts: 4, firstPasses: 4 }), 'trusted');
  assert.equal(tierForRecord({ attempts: 2, firstPasses: 1 }), 'standard');
  assert.equal(tierForRecord({ attempts: 3, firstPasses: 1 }), 'watched');
  const totals = summarizeLedger([
    { kind: 'fee-income', direction: 'in', amountTinybar: 100_000 },
    { kind: 'bounty-payout', direction: 'out', amountTinybar: 5_000_000 },
    { kind: 'conversion', direction: 'out', amountTinybar: 40_000 },
  ]);
  assert.equal(totals.netTinybar, 100_000 - 5_000_000);
  assert.equal(totals.convertedTinybar, 40_000);
  assert.equal(formatHbar(-11_010_000), '-0.1101');
  assert.equal(formatHbar(977_46530157), '977.46530157');
});
