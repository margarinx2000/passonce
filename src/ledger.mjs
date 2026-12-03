import { HcsVerdictLog } from './verdictlog.mjs';

/**
 * Revenue & cost ledger — the desk's public books.
 *
 * The desk is an agent that must pay its own way: it earns metered x402
 * fees and spends on bounties, on the Hedera network fees for its own
 * transactions, and on converting fee income into the pool token. Every
 * one of those economic events is written to the SAME public HCS topic
 * as the verdicts, as a compact message with type "ledger" (distinct
 * from verdict payloads, which carry "verdict"/"filerId" keys), so the
 * books can be audited by anyone from the mirror node alone:
 *
 *   { type: 'ledger', desk, accountId, kind, direction, amountTinybar,
 *     counterparty, txId, ref, note, at }
 *
 *   kind 'fee-income'   direction 'in'   an x402 fee settled for a filing
 *                                        (txId = the settlement tx)
 *   kind 'bounty-payout' direction 'out' a first-pass bounty transfer
 *                                        (txId = the payout tx)
 *   kind 'network-fee'  direction 'out'  a Hedera network fee the desk
 *                                        paid for one of its own inputs:
 *                                        publishing a verdict, or the
 *                                        bounty transfer itself
 *                                        (txId = the transaction that
 *                                        incurred the fee)
 *   kind 'conversion'   direction 'out'  fee income converted into the
 *                                        bounty-pool token via Uniswap
 *                                        (a treasury move, not a cost:
 *                                        summarizeLedger lists it apart
 *                                        from earned/spent)
 *
 * Two honest exclusions, by construction:
 *  - The ledger does not book the publication fee of its own entries
 *    (that would recurse forever). Measured on the live topic, one
 *    entry costs 696,357 tinybar (≈0.007 HBAR) in network fees, visible
 *    in the desk account's HashScan transaction history.
 *  - ENS record writes are paid in Sepolia ETH gas, not HBAR; they are
 *    described in the README's economic model, not in this HBAR ledger.
 *
 * Implementations mirror the verdict log: MemoryLedgerLog for local
 * runs, HcsLedgerLog for the live topic. Both expose:
 * append(entry) -> { seq, ref }, entries() -> [{ seq, ref, entry, at }].
 */

export const LEDGER_KINDS = ['fee-income', 'bounty-payout', 'network-fee', 'conversion'];

/** Build one ledger entry (compact: it must fit one HCS message). */
export function ledgerEntry({
  desk, accountId, kind, direction, amountTinybar,
  counterparty = null, txId = null, ref = null, note = '',
}) {
  if (!LEDGER_KINDS.includes(kind)) throw new Error(`unknown ledger kind: ${kind}`);
  if (direction !== 'in' && direction !== 'out') throw new Error(`unknown ledger direction: ${direction}`);
  return {
    type: 'ledger',
    desk, accountId, kind, direction, amountTinybar,
    counterparty, txId, ref, note,
    at: new Date().toISOString(),
  };
}

/**
 * Running totals over raw ledger entries.
 * earned = sum of 'in'; spent = sum of 'out' EXCLUDING conversions (a
 * conversion moves the desk's own money between assets — it is neither
 * revenue nor a cost); net = earned - spent.
 */
export function summarizeLedger(entries) {
  let earnedTinybar = 0;
  let spentTinybar = 0;
  let convertedTinybar = 0;
  const byKind = {};
  for (const entry of entries ?? []) {
    const amount = entry?.amountTinybar ?? 0;
    if (!entry?.kind) continue;
    byKind[entry.kind] = (byKind[entry.kind] ?? 0) + amount;
    if (entry.kind === 'conversion') {
      convertedTinybar += amount;
    } else if (entry.direction === 'in') {
      earnedTinybar += amount;
    } else if (entry.direction === 'out') {
      spentTinybar += amount;
    }
  }
  return {
    earnedTinybar,
    spentTinybar,
    netTinybar: earnedTinybar - spentTinybar,
    convertedTinybar,
    byKind,
  };
}

export class MemoryLedgerLog {
  constructor() {
    this._entries = [];
  }

  async append(entry) {
    const seq = this._entries.length + 1;
    const stored = { seq, ref: `memory-ledger-${seq}`, entry, at: entry.at ?? new Date().toISOString() };
    this._entries.push(stored);
    return { seq, ref: stored.ref };
  }

  entries() {
    return [...this._entries];
  }
}

/** Ledger on the desk's public HCS topic (the same topic as the verdicts). */
export class HcsLedgerLog {
  constructor({ topicId, operatorId, operatorKey }) {
    this._log = new HcsVerdictLog({ topicId, operatorId, operatorKey });
    this.topicId = topicId;
    this._entries = [];
  }

  async append(entry) {
    const { seq, ref } = await this._log.append(entry);
    this._entries.push({ seq, ref, entry, at: entry.at ?? new Date().toISOString() });
    return { seq, ref };
  }

  entries() {
    return [...this._entries];
  }
}

/** Pick the ledger implementation from config, like createVerdictLog. */
export function createLedgerLog({ hcsTopicId, operatorId, operatorKey }) {
  if (hcsTopicId) return new HcsLedgerLog({ topicId: hcsTopicId, operatorId, operatorKey });
  return new MemoryLedgerLog();
}
