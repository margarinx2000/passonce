/**
 * Read the public verdict wall back from Hedera — the read side of
 * src/verdictlog.mjs.
 *
 * The desk appends every verdict to an HCS topic; this module fetches the
 * topic's messages from a mirror node and reassembles them into verdicts,
 * so the directory page (and any auditor) can show the wall from the
 * public log itself rather than from the desk's local mirror.
 *
 * Verdict JSON usually exceeds the 1,024-byte HCS chunk limit, so the SDK
 * splits it into chunked messages: the mirror returns one entry per chunk
 * with chunk_info { initial_transaction_id, number, total }. Chunks are
 * reassembled per initial transaction, in chunk-number order.
 */

const DEFAULT_MIRROR = 'https://testnet.mirrornode.hedera.com';

/**
 * Reassemble mirror-node topic messages into parsed JSON payloads.
 * Pure function (unit-tested): messages must be in ascending sequence
 * order, as the mirror returns them with order=asc.
 *
 * @param {Array<{sequence_number:number, message:string, chunk_info?:object}>} messages
 * @returns {Array<{seq:number, payload:any}>} payloads that parsed as JSON,
 *   in sequence order. Non-JSON messages are skipped, never guessed at.
 */
/**
 * Stable grouping key for one chunked message. The mirror node returns
 * chunk_info.initial_transaction_id as an OBJECT ({ account_id, nonce,
 * scheduled, transaction_valid_start }), not a string — keying a Map on
 * the object itself would never group two chunks together (verified
 * against the live topic 0.0.11710053).
 */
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
  const pending = new Map(); // chunk group key -> { total, parts: Map<number, Buffer>, seq }
  const emit = (seq, bytes) => {
    try {
      out.push({ seq, payload: JSON.parse(bytes.toString('utf8')) });
    } catch { /* not a JSON payload (e.g. a foreign message on the topic) */ }
  };
  for (const m of messages) {
    const bytes = Buffer.from(m.message ?? '', 'base64');
    const info = m.chunk_info;
    if (!info) {
      emit(m.sequence_number, bytes);
      continue;
    }
    let group = pending.get(chunkGroupKey(info.initial_transaction_id));
    if (!group) {
      group = { total: info.total, parts: new Map(), seq: m.sequence_number };
      pending.set(chunkGroupKey(info.initial_transaction_id), group);
    }
    group.parts.set(info.number, bytes);
    if (group.parts.size === group.total) {
      const ordered = [...group.parts.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b);
      emit(group.seq, Buffer.concat(ordered));
      pending.delete(chunkGroupKey(info.initial_transaction_id));
    }
  }
  return out.sort((a, b) => a.seq - b.seq);
}

/**
 * Fetch every JSON payload on a topic from the mirror node (paginated)
 * and reassemble chunked messages. Returns [{ seq, payload }] for every
 * payload that parsed as JSON, verdicts and ledger entries alike.
 */
export async function fetchTopicPayloads(topicId, { fetchImpl = fetch, mirrorBase = DEFAULT_MIRROR, maxPages = 25 } = {}) {
  if (!topicId) return [];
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

/**
 * Fetch every verdict on a topic from the mirror node.
 * Returns [{ seq, verdict }] — only payloads shaped like desk verdicts
 * (ledger entries on the same topic are a different shape and skipped).
 */
export async function fetchHcsVerdicts(topicId, opts = {}) {
  return (await fetchTopicPayloads(topicId, opts))
    .filter(({ payload }) => payload && typeof payload === 'object' && 'verdict' in payload && 'filerId' in payload)
    .map(({ seq, payload }) => ({ seq, verdict: payload }));
}

/**
 * Fetch the desk's revenue/cost ledger from a topic.
 * Returns [{ seq, entry }] — only payloads with type 'ledger'
 * (see src/ledger.mjs), in sequence order.
 */
export async function fetchHcsLedger(topicId, opts = {}) {
  return (await fetchTopicPayloads(topicId, opts))
    .filter(({ payload }) => payload && typeof payload === 'object' && payload.type === 'ledger')
    .map(({ seq, payload }) => ({ seq, entry: payload }));
}
