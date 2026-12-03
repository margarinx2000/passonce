/**
 * BerkasBenar — static public directory page (GitHub Pages, docs/).
 *
 * Everything on this page is read client-side from public APIs, in the
 * visitor's browser, with no server and no keys:
 *   - Hedera mirror node REST: the verdict wall + revenue/cost ledger
 *     (HCS topic messages, chunk-reassembled exactly like src/hcsread.mjs)
 *     and the desk/filer account balances.
 *   - ENSv2 on Sepolia via a public RPC (eth_call only): the desk's
 *     published rules (checklist hash, fee schedule, HCS topic, pool
 *     token) on berkasbenar.eth, and each filer's first-pass record on
 *     its subname — the same reads the desk itself performs.
 *
 * The ENSv2 read path mirrors src/ens-v2.mjs: registry -> resolver ->
 * ENSIP-10 resolve(dnsEncodedName, text(node, key)). Keccak-256,
 * namehash, DNS encoding and the minimal ABI codec below are
 * self-contained (no CDN dependency) and are unit-tested in Node
 * against viem (test/static-page.test.mjs).
 *
 * The pure helpers are exported for those tests; main() runs only in a
 * browser (guarded by typeof document).
 */

export const CONFIG = {
  deskName: 'berkasbenar-desk',
  deskAccountId: '0.0.11682288',
  hcsTopicId: '0.0.11710053',
  deskEnsName: 'berkasbenar.eth',
  filers: [
    { label: 'careful', accountId: '0.0.11710035' },
    { label: 'sloppy', accountId: '0.0.11710041' },
  ],
  mirrorBase: 'https://testnet.mirrornode.hedera.com',
  sepoliaRpc: 'https://ethereum-sepolia-rpc.publicnode.com',
  ethRegistry: '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4', // ENSv2 ETH Registry, Sepolia
  hashscanBase: 'https://hashscan.io/testnet',
  sepoliaExplorer: 'https://sepolia.etherscan.io',
};

/** The published checklist (ids + labels, in order) — its sha256 is the
 *  checklist hash the desk publishes on its ENS name; main() verifies
 *  the two match and says so on the page. Mirrors src/checklist.mjs. */
export const CHECKLIST_ITEMS = [
  { id: 'applicant-name', label: 'Applicant name present (3-80 chars)' },
  { id: 'applicant-id-format', label: 'Applicant ID matches ID-NNNNNN' },
  { id: 'activity-code', label: 'Activity code is one of RETAIL, FOOD, WORKSHOP, OFFICE' },
  { id: 'site-area', label: 'Site area is a number in (0, 10000] sqm' },
  { id: 'date-window', label: 'Dates are ISO, end after start, span at most 366 days' },
  { id: 'fee-band-consistency', label: 'Declared fee band equals the band derived from site area' },
  { id: 'attachment-hash', label: 'Attachment hash matches the attachment content' },
  { id: 'contact-email', label: 'Contact email is well-formed' },
];

export const TEXT_KEYS = {
  checklistHash: 'berkasbenar.checklist-hash',
  feeSchedule: 'berkasbenar.fee-schedule',
  hcsTopic: 'berkasbenar.hcs-topic',
  poolToken: 'berkasbenar.pool-token',
  attempts: 'berkasbenar.attempts',
  firstPasses: 'berkasbenar.first-passes',
};

/* ------------------------------------------------------------------ */
/* Keccak-256 (Keccak-f[1600], BigInt lanes; NOT SHA3 — domain 0x01)   */
/* ------------------------------------------------------------------ */

const MASK64 = (1n << 64n) - 1n;
const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
// Rotation offsets r[x + 5*y] (Keccak reference, Table 2).
const KECCAK_RHO = [
  0, 1, 62, 28, 27,
  36, 44, 6, 55, 20,
  3, 10, 43, 25, 39,
  41, 45, 15, 21, 8,
  18, 2, 61, 56, 14,
];

const rotl64 = (v, n) => (n === 0 ? v : (((v << BigInt(n)) | (v >> BigInt(64 - n))) & MASK64));

function keccakF1600(state) {
  const C = new Array(5);
  const D = new Array(5);
  const B = new Array(25);
  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) C[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    for (let x = 0; x < 5; x++) D[x] = C[(x + 4) % 5] ^ rotl64(C[(x + 1) % 5], 1);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) state[x + 5 * y] ^= D[x];
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(state[x + 5 * y], KECCAK_RHO[x + 5 * y]);
      }
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        state[x + 5 * y] = B[x + 5 * y] ^ ((~B[((x + 1) % 5) + 5 * y] & MASK64) & B[((x + 2) % 5) + 5 * y]);
      }
    }
    state[0] ^= KECCAK_RC[round];
  }
}

/** keccak256(bytes: Uint8Array) -> Uint8Array(32). Rate 136, pad10*1. */
export function keccak256(input) {
  const rate = 136;
  const state = new Array(25).fill(0n);
  const padded = new Uint8Array(input.length + (rate - (input.length % rate)));
  padded.set(input);
  padded[input.length] = 0x01;
  padded[padded.length - 1] |= 0x80;
  for (let block = 0; block < padded.length; block += rate) {
    for (let lane = 0; lane < rate / 8; lane++) {
      let v = 0n;
      for (let b = 7; b >= 0; b--) v = (v << 8n) | BigInt(padded[block + lane * 8 + b]);
      state[lane] ^= v;
    }
    keccakF1600(state);
  }
  const out = new Uint8Array(32);
  for (let lane = 0; lane < 4; lane++) {
    let v = state[lane];
    for (let b = 0; b < 8; b++) {
      out[lane * 8 + b] = Number(v & 0xffn);
      v >>= 8n;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Byte/hex helpers                                                    */
/* ------------------------------------------------------------------ */

export const utf8 = (s) => new TextEncoder().encode(s);
export const bytesToHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
export const hexToBytes = (hex) => {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return out;
};
const concatBytes = (...parts) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
};
export const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/* ------------------------------------------------------------------ */
/* ENS name primitives                                                 */
/* ------------------------------------------------------------------ */

/** DNS wire encoding: length-prefixed labels, zero-terminated. */
export function dnsEncode(name) {
  const parts = [];
  for (const label of name.split('.')) {
    const bytes = utf8(label);
    parts.push(new Uint8Array([bytes.length]), bytes);
  }
  parts.push(new Uint8Array([0]));
  return concatBytes(...parts);
}

/** ENS namehash: keccak fold over labels, right to left. */
export function namehash(name) {
  let node = new Uint8Array(32);
  if (name === '') return node;
  const labels = name.split('.');
  for (let i = labels.length - 1; i >= 0; i--) {
    node = keccak256(concatBytes(node, keccak256(utf8(labels[i]))));
  }
  return node;
}

/* ------------------------------------------------------------------ */
/* Minimal ABI codec: string / bytes / bytes32 / address               */
/* ------------------------------------------------------------------ */

const word = (bigint) => bigint.toString(16).padStart(64, '0');
const pad32 = (hex) => hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');

function encodeTail(type, value) {
  if (type === 'string') {
    const bytes = utf8(value);
    return word(BigInt(bytes.length)) + pad32(bytesToHex(bytes));
  }
  if (type === 'bytes') {
    const bytes = typeof value === 'string' ? hexToBytes(value) : value;
    return word(BigInt(bytes.length)) + pad32(bytesToHex(bytes));
  }
  throw new Error(`unsupported dynamic ABI type: ${type}`);
}

function encodeStatic(type, value) {
  if (type === 'bytes32') return bytesToHex(typeof value === 'string' ? hexToBytes(value) : value).padStart(64, '0');
  if (type === 'address') return String(value).replace(/^0x/, '').toLowerCase().padStart(64, '0');
  throw new Error(`unsupported static ABI type: ${type}`);
}

const isDynamic = (type) => type === 'string' || type === 'bytes';

/**
 * Encode a function call. `types` are the argument types in order.
 * Returns 0x-prefixed calldata hex.
 */
export function encodeCall(signature, types, values) {
  const selector = bytesToHex(keccak256(utf8(signature)).slice(0, 4));
  let head = '';
  let tail = '';
  let tailOffset = types.length * 32;
  types.forEach((type, i) => {
    if (isDynamic(type)) {
      head += word(BigInt(tailOffset));
      const encoded = encodeTail(type, values[i]);
      tail += encoded;
      tailOffset += encoded.length / 2;
    } else {
      head += encodeStatic(type, values[i]);
    }
  });
  return `0x${selector}${head}${tail}`;
}

const readWord = (hex, byteOffset) => hex.slice(2 + byteOffset * 2, 2 + byteOffset * 2 + 64);

/** Decode an address from the word at `byteOffset` in a 0x-hex result. */
export function decodeAddress(hex, byteOffset = 0) {
  return `0x${readWord(hex, byteOffset).slice(24)}`;
}

/** Decode a dynamic string/bytes whose offset word sits at `byteOffset`. */
export function decodeDynamic(hex, byteOffset = 0) {
  const offset = Number(BigInt(`0x${readWord(hex, byteOffset)}`));
  const length = Number(BigInt(`0x${readWord(hex, offset)}`));
  const data = hex.slice(2 + (offset + 32) * 2, 2 + (offset + 32) * 2 + length * 2);
  return hexToBytes(data);
}
export const decodeString = (hex, byteOffset = 0) => new TextDecoder().decode(decodeDynamic(hex, byteOffset));

/* ------------------------------------------------------------------ */
/* HCS topic read side (port of src/hcsread.mjs)                       */
/* ------------------------------------------------------------------ */

export function chunkGroupKey(initialTransactionId) {
  if (typeof initialTransactionId === 'string') return initialTransactionId;
  const t = initialTransactionId ?? {};
  const account = t.account_id;
  const accountStr = typeof account === 'object' && account !== null
    ? `${account.shard}.${account.realm}.${account.num}`
    : String(account ?? '');
  return `${accountStr}-${t.transaction_valid_start ?? ''}-${t.nonce ?? 0}-${t.scheduled ?? false}`;
}

export function reassembleTopicMessages(messages) {
  const out = [];
  const pending = new Map();
  const emit = (seq, bytes) => {
    try {
      out.push({ seq, payload: JSON.parse(new TextDecoder().decode(bytes)) });
    } catch { /* not a JSON payload */ }
  };
  for (const m of messages) {
    const bytes = b64ToBytes(m.message ?? '');
    const info = m.chunk_info;
    if (!info) {
      emit(m.sequence_number, bytes);
      continue;
    }
    const key = chunkGroupKey(info.initial_transaction_id);
    let group = pending.get(key);
    if (!group) {
      group = { total: info.total, parts: new Map(), seq: m.sequence_number };
      pending.set(key, group);
    }
    group.parts.set(info.number, bytes);
    if (group.parts.size === group.total) {
      const ordered = [...group.parts.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b);
      emit(group.seq, concatBytes(...ordered));
      pending.delete(key);
    }
  }
  return out.sort((a, b) => a.seq - b.seq);
}

/* ------------------------------------------------------------------ */
/* Fee/tier + ledger summaries (ports of src/fees.mjs, src/ledger.mjs) */
/* ------------------------------------------------------------------ */

export function tierForRecord(record) {
  const attempts = record?.attempts ?? 0;
  const firstPasses = record?.firstPasses ?? 0;
  if (attempts === 0) return 'new';
  const rate = firstPasses / attempts;
  if (attempts >= 3 && rate >= 0.8) return 'trusted';
  if (rate >= 0.5) return 'standard';
  return 'watched';
}

export function summarizeLedger(entries) {
  let earnedTinybar = 0;
  let spentTinybar = 0;
  let convertedTinybar = 0;
  const byKind = {};
  for (const entry of entries ?? []) {
    const amount = entry?.amountTinybar ?? 0;
    if (!entry?.kind) continue;
    byKind[entry.kind] = (byKind[entry.kind] ?? 0) + amount;
    if (entry.kind === 'conversion') convertedTinybar += amount;
    else if (entry.direction === 'in') earnedTinybar += amount;
    else if (entry.direction === 'out') spentTinybar += amount;
  }
  return { earnedTinybar, spentTinybar, netTinybar: earnedTinybar - spentTinybar, convertedTinybar, byKind };
}

/** tinybar -> HBAR string, sign-aware (port of src/directory.mjs). */
export function formatHbar(tinybar) {
  let n = BigInt(tinybar ?? 0);
  const sign = n < 0n ? '-' : '';
  if (n < 0n) n = -n;
  const whole = n / 100_000_000n;
  const frac = (n % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '');
  return frac ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}

/* ------------------------------------------------------------------ */
/* Network reads (browser fetch; injected fetch in tests)              */
/* ------------------------------------------------------------------ */

export async function fetchTopicPayloads(topicId, { fetchImpl = fetch, mirrorBase = CONFIG.mirrorBase, maxPages = 25 } = {}) {
  const messages = [];
  let url = `${mirrorBase}/api/v1/topics/${topicId}/messages?order=asc&limit=100`;
  for (let page = 0; url && page < maxPages; page++) {
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`mirror node ${res.status} for topic ${topicId} messages`);
    const body = await res.json();
    messages.push(...(body.messages ?? []));
    const next = body.links?.next;
    url = next ? `${mirrorBase}${next}` : null;
  }
  return reassembleTopicMessages(messages);
}

export async function fetchAccountBalanceTinybar(accountId, { fetchImpl = fetch, mirrorBase = CONFIG.mirrorBase } = {}) {
  const res = await fetchImpl(`${mirrorBase}/api/v1/accounts/${accountId}`);
  if (!res.ok) throw new Error(`mirror node ${res.status} for account ${accountId}`);
  const body = await res.json();
  return body.balance?.balance ?? null;
}

async function ethCall(to, data, { fetchImpl = fetch, rpcUrl = CONFIG.sepoliaRpc } = {}) {
  const res = await fetchImpl(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
  });
  if (!res.ok) throw new Error(`Sepolia RPC ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`Sepolia RPC error: ${body.error.message ?? JSON.stringify(body.error)}`);
  return body.result;
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/** The registry that owns `name` plus the label within it (ENSv2 walk). */
export async function registryContextFor(name, opts = {}) {
  const labels = name.split('.');
  if (labels.length === 2) return { registry: CONFIG.ethRegistry, label: labels[0] };
  if (labels.length === 3) {
    const sub = decodeAddress(await ethCall(
      CONFIG.ethRegistry,
      encodeCall('getSubregistry(string)', ['string'], [labels[1]]),
      opts,
    ));
    if (sub === ZERO_ADDRESS) return null;
    return { registry: sub, label: labels[0] };
  }
  throw new Error(`unsupported ENS name shape: ${name}`);
}

/** Read one ENSv2 text record (registry -> resolver -> ENSIP-10 resolve). Null when unset. */
export async function readEnsText(name, key, opts = {}) {
  const ctx = await registryContextFor(name, opts);
  if (!ctx) return null;
  const resolver = decodeAddress(await ethCall(
    ctx.registry,
    encodeCall('getResolver(string)', ['string'], [ctx.label]),
    opts,
  ));
  if (resolver === ZERO_ADDRESS) return null;
  const inner = encodeCall('text(bytes32,string)', ['bytes32', 'string'], [namehash(name), key]);
  const result = await ethCall(
    resolver,
    encodeCall('resolve(bytes,bytes)', ['bytes', 'bytes'], [dnsEncode(name), hexToBytes(inner)]),
    opts,
  );
  const payload = decodeDynamic(result, 0); // resolve() returns bytes
  const value = new TextDecoder().decode(decodeDynamic(`0x${bytesToHex(payload)}`, 0));
  return value === '' ? null : value;
}

/* ------------------------------------------------------------------ */
/* Browser rendering                                                   */
/* ------------------------------------------------------------------ */

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');
const e = escapeHtml;

const hashscanTx = (txId) => {
  const ts = String(txId).split('@')[1];
  return ts ? `${CONFIG.hashscanBase}/transaction/${ts}` : null;
};
const txLink = (txId) => {
  if (!txId) return '';
  const url = hashscanTx(txId);
  return url ? ` <a href="${e(url)}">${e(txId)}</a>` : ` ${e(txId)}`;
};

async function main() {
  const app = document.getElementById('app');
  const status = document.getElementById('status');
  const problems = [];
  const note = (label, err) => problems.push(`${label}: ${err?.message ?? err}`);

  // --- Hedera side: verdict wall, ledger, balances (mirror node) ---
  let verdicts = [];
  let ledger = [];
  let deskBalance = null;
  const filerBalances = {};
  try {
    const payloads = await fetchTopicPayloads(CONFIG.hcsTopicId);
    verdicts = payloads
      .filter(({ payload }) => payload && typeof payload === 'object' && 'verdict' in payload && 'filerId' in payload)
      .map(({ seq, payload }) => ({ seq, verdict: payload }));
    ledger = payloads
      .filter(({ payload }) => payload && typeof payload === 'object' && payload.type === 'ledger')
      .map(({ seq, payload }) => ({ seq, entry: payload }));
  } catch (err) { note('HCS topic read', err); }
  try {
    deskBalance = await fetchAccountBalanceTinybar(CONFIG.deskAccountId);
    for (const f of CONFIG.filers) {
      filerBalances[f.accountId] = await fetchAccountBalanceTinybar(f.accountId);
    }
  } catch (err) { note('balance read', err); }

  // --- ENS side: desk rules + filer records (Sepolia ENSv2) ---
  let rules = null;
  const filerRecords = {};
  try {
    const [checklistHash, feeScheduleRaw, hcsTopic, poolToken] = await Promise.all([
      readEnsText(CONFIG.deskEnsName, TEXT_KEYS.checklistHash),
      readEnsText(CONFIG.deskEnsName, TEXT_KEYS.feeSchedule),
      readEnsText(CONFIG.deskEnsName, TEXT_KEYS.hcsTopic),
      readEnsText(CONFIG.deskEnsName, TEXT_KEYS.poolToken),
    ]);
    rules = {
      checklistHash,
      feeSchedule: feeScheduleRaw ? JSON.parse(feeScheduleRaw) : null,
      hcsTopic,
      poolToken,
    };
  } catch (err) { note('ENS desk rules read', err); }
  for (const f of CONFIG.filers) {
    const name = `${f.label}.${CONFIG.deskEnsName}`;
    try {
      const [attempts, firstPasses] = await Promise.all([
        readEnsText(name, TEXT_KEYS.attempts),
        readEnsText(name, TEXT_KEYS.firstPasses),
      ]);
      filerRecords[f.accountId] = attempts === null || firstPasses === null
        ? null
        : { attempts: Number(attempts), firstPasses: Number(firstPasses), ensName: name };
    } catch (err) {
      note(`ENS record read for ${name}`, err);
      filerRecords[f.accountId] = null;
    }
  }

  // Verify the embedded checklist against the ENS-published hash.
  let checklistVerified = null;
  if (rules?.checklistHash && globalThis.crypto?.subtle) {
    try {
      const canonical = CHECKLIST_ITEMS.map((i) => `${i.id}:${i.label}`).join('\n');
      const digest = await crypto.subtle.digest('SHA-256', utf8(canonical));
      checklistVerified = bytesToHex(new Uint8Array(digest)) === rules.checklistHash.toLowerCase();
    } catch { checklistVerified = null; }
  }

  const totals = summarizeLedger(ledger.map((r) => r.entry));
  const fs = rules?.feeSchedule ?? {};
  const filerRows = CONFIG.filers.map((f) => {
    const rec = filerRecords[f.accountId];
    const balance = filerBalances[f.accountId];
    if (!rec) {
      return `<tr><td><code>${e(f.accountId)}</code><br><code>${e(f.label)}.${e(CONFIG.deskEnsName)}</code></td><td colspan="3">no ENS record readable</td><td>${balance === null || balance === undefined ? '—' : `${e(formatHbar(balance))} HBAR`}</td></tr>`;
    }
    const rate = rec.attempts > 0 ? `${Math.round((rec.firstPasses / rec.attempts) * 100)}%` : '—';
    return `<tr><td><code>${e(f.accountId)}</code><br><code>${e(rec.ensName)}</code></td><td>${rec.attempts}</td><td>${rec.firstPasses}</td><td>${rate}</td><td><span class="badge tier">${e(tierForRecord(rec))}</span></td><td>${balance === null || balance === undefined ? '—' : `${e(formatHbar(balance))} HBAR`}</td></tr>`;
  }).join('\n');

  const wallCards = verdicts.length
    ? [...verdicts].reverse().map(({ seq, verdict: v }) => {
        const badge = v.verdict === 'accepted-first-pass' ? 'ok' : v.verdict === 'accepted' ? 'mid' : 'bad';
        const failed = (v.failedItems ?? []).length
          ? `<div class="failed">Failed items: ${v.failedItems.map((i) => `<code>${e(i)}</code>`).join(' ')}</div>`
          : '';
        const bounty = v.bounty
          ? `<div>Bounty paid: <strong>${e(formatHbar(v.bounty.amountTinybar))} HBAR</strong>${txLink(v.bounty.txId)}</div>`
          : '<div>No bounty.</div>';
        return `<article class="card">
  <header><span class="badge ${badge}">${e(v.verdict)}</span> <span class="seq">HCS seq ${e(seq)}</span></header>
  <div>Filer <code>${e(v.filerId)}</code> · application <code>${e(v.applicationId)}</code> · ${e(v.at ?? '')}</div>
  <div>Fee: ${e(formatHbar(v.fee?.totalTinybar))} HBAR (tier ${e(v.fee?.tier ?? '')}, metered per checklist item) · settlement${txLink(v.settlementTx)}</div>
  ${failed}
  ${bounty}
</article>`;
      }).join('\n')
    : '<p>No verdicts readable from the topic yet.</p>';

  const ledgerTable = ledger.length
    ? `<table>
<tr><th>HCS seq</th><th>Kind</th><th>Amount (HBAR)</th><th>Counterparty</th><th>Transaction</th><th>Note</th></tr>
${[...ledger].reverse().map(({ seq, entry: en }) => {
        const sign = en.kind === 'conversion' ? '↔' : en.direction === 'in' ? '+' : '−';
        return `<tr><td>${e(seq)}</td><td>${e(en.kind)}</td><td>${sign} ${e(formatHbar(en.amountTinybar))}</td><td>${en.counterparty ? `<code>${e(en.counterparty)}</code>` : '—'}</td><td>${en.txId ? txLink(en.txId) : '—'}</td><td>${e(en.note ?? '')}</td></tr>`;
      }).join('\n')}
</table>`
    : '<p>No ledger entries readable from the topic yet.</p>';

  app.innerHTML = `
<h2>The desk</h2>
<p>Desk <strong>${e(CONFIG.deskName)}</strong> · ENS name <code>${e(CONFIG.deskEnsName)}</code> (Sepolia ENSv2) · Hedera testnet account <a href="${e(CONFIG.hashscanBase)}/account/${e(CONFIG.deskAccountId)}">${e(CONFIG.deskAccountId)}</a> · verdict + ledger log <a href="${e(CONFIG.hashscanBase)}/topic/${e(CONFIG.hcsTopicId)}">HCS topic ${e(CONFIG.hcsTopicId)}</a></p>
<p>The rules this desk judges against are published as text records on its ENS name; the desk re-reads them at boot and refuses to serve if they diverge from the code it runs. This page performs the same reads in your browser.</p>
<div class="grid">
  <div class="stat"><b>${deskBalance === null ? '—' : `${e(formatHbar(deskBalance))} HBAR`}</b>desk account balance (mirror node)</div>
  <div class="stat"><b>${e(formatHbar(totals.earnedTinybar))} HBAR</b>earned (fees in, per ledger)</div>
  <div class="stat"><b>${e(formatHbar(totals.spentTinybar))} HBAR</b>spent (bounties + network fees)</div>
  <div class="stat"><b>${e(formatHbar(totals.netTinybar))} HBAR</b>net (per ledger)</div>
</div>

<h2>Checklist &amp; fees</h2>
${rules ? `<p>Read from <code>${e(CONFIG.deskEnsName)}</code> just now: checklist hash <code>${e(rules.checklistHash ?? '—')}</code>${checklistVerified === true ? ' — <strong>matches the checklist below</strong>' : checklistVerified === false ? ' — <strong>does NOT match the checklist below</strong>' : ''}; HCS topic record <code>${e(rules.hcsTopic ?? '—')}</code>; pool token <code>${e(rules.poolToken ?? '—')}</code>.</p>
<p>A submission fee is metered per item validated, not flat: base ${e(formatHbar(fs.baseTinybar ?? 0))} HBAR + ${e(formatHbar(fs.perItemTinybar ?? 0))} HBAR per item. A first-pass acceptance pays a bounty of ${e(formatHbar(fs.baseBountyTinybar ?? 0))} HBAR, scaled by the filer's tier.</p>` : '<p>ENS desk rules could not be read (see status below).</p>'}
<ul>
${CHECKLIST_ITEMS.map((i) => `<li><code>${e(i.id)}</code> — ${e(i.label)}</li>`).join('\n')}
</ul>

<h2>Filers</h2>
<p>Each filer's first-pass record lives on its ENS subname; the desk reads the tier from ENS at submission time and prices from it. No record, no service.</p>
<table>
<tr><th>Filer</th><th>Attempts</th><th>First passes</th><th>First-pass rate</th><th>Tier</th><th>Balance</th></tr>
${filerRows}
</table>

<h2>Verdict wall</h2>
<p>Every verdict the desk has issued, read live from HCS topic ${e(CONFIG.hcsTopicId)} via the Hedera mirror node.</p>
${wallCards}

<h2>Revenue &amp; cost ledger</h2>
<p>The desk's public books for the demo period, read live from the same HCS topic. The desk earns metered x402 fees and pays its own way: first-pass bounties, and the Hedera network fees for publishing verdicts and moving money. Every amount names the on-chain transaction it came from. (Each ledger entry's own publication fee, 696,357 tinybar ≈ 0.007 HBAR in the live run, is not self-recorded; it is visible in the desk account's HashScan history.)</p>
${ledgerTable}

<footer>
<p>Data sources, all read in your browser just now: Hedera testnet mirror node (topic messages + balances) and Sepolia ENSv2 via a public RPC (desk rules + filer records). No server, no keys, nothing hard-coded except the desk's public addresses and the published checklist. Generated ${e(new Date().toISOString())}.</p>
</footer>`;

  status.textContent = problems.length
    ? `Some reads failed — the page shows what could be loaded. ${problems.join(' · ')}`
    : 'All data loaded live from Hedera testnet and Sepolia ENSv2.';
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main);
  } else {
    main();
  }
}
