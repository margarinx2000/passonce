import {
  Client,
  TopicMessageSubmitTransaction,
} from '@hiero-ledger/sdk';
import { parsePrivateKey } from './keys.mjs';

/**
 * Verdict log interface — the public "rejection wall".
 *
 * Every verdict the desk issues (accepted, accepted-first-pass, rejected,
 * with the failed checklist items named) is appended here. Anyone can read
 * the log and audit the desk's decisions against the published checklist.
 *
 * Implementations:
 *  - MemoryVerdictLog: in-memory, for the local demo and tests.
 *  - HcsVerdictLog: submits each verdict as an HCS topic message on Hedera
 *    testnet. Code-complete; it goes live when HCS_TOPIC_ID and the desk
 *    operator key are provided by the Day-1 gate (see BUILD-LOG.md).
 *
 * Both expose: append(verdict) -> { seq, ref, txId, feeTinybar },
 * entries() -> local mirror. feeTinybar is what the operator paid to
 * publish the message (read back from the transaction record, best
 * effort) — the desk's revenue/cost ledger books it as an input cost.
 */

export class MemoryVerdictLog {
  constructor() {
    this._entries = [];
  }

  async append(verdict) {
    const seq = this._entries.length + 1;
    const entry = { seq, ref: `memory-${seq}`, verdict, at: new Date().toISOString() };
    this._entries.push(entry);
    return { seq, ref: entry.ref, txId: entry.ref, feeTinybar: 0 };
  }

  entries() {
    return [...this._entries];
  }
}

export class HcsVerdictLog {
  /**
   * @param {{ topicId: string, operatorId: string, operatorKey: string }} opts
   */
  constructor({ topicId, operatorId, operatorKey }) {
    if (!topicId) throw new Error('HcsVerdictLog requires a topic id (HCS_TOPIC_ID)');
    this.topicId = topicId;
    this.client = Client.forTestnet().setOperator(operatorId, parsePrivateKey(operatorKey));
    this._entries = [];
  }

  async append(verdict) {
    const message = JSON.stringify(verdict);
    const submit = await new TopicMessageSubmitTransaction()
      .setTopicId(this.topicId)
      .setMessage(message)
      .execute(this.client);
    const receipt = await submit.getReceipt(this.client);
    const seq = receipt.topicSequenceNumber?.toNumber?.() ?? receipt.topicSequenceNumber;
    const ref = `hcs:${this.topicId}:${seq}`;
    const txId = submit.transactionId.toString();
    // Best-effort fee capture: the transaction record states what the
    // operator (the desk) paid to publish this message. The ledger books
    // it as an input cost; a record lookup failure must not lose the
    // verdict itself, so the fee is simply absent then.
    let feeTinybar;
    try {
      const record = await submit.getRecord(this.client);
      const fee = record.transactionFee?.toTinybars?.();
      feeTinybar = fee?.toNumber?.() ?? (fee != null ? Number(fee) : undefined);
    } catch { /* fee unknown; the verdict is already on the topic */ }
    this._entries.push({ seq, ref, verdict, at: new Date().toISOString() });
    return { seq, ref, txId, feeTinybar };
  }

  entries() {
    return [...this._entries];
  }
}

/**
 * Pick the log implementation from config: HCS when a topic id is configured,
 * in-memory otherwise.
 */
export function createVerdictLog({ hcsTopicId, operatorId, operatorKey }) {
  if (hcsTopicId) return new HcsVerdictLog({ topicId: hcsTopicId, operatorId, operatorKey });
  return new MemoryVerdictLog();
}
