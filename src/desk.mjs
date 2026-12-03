import { CHECKLIST, publishedChecklist } from './checklist.mjs';
import { validateApplication } from './validator.mjs';
import { quoteFee, quoteBounty, tierForRecord, FEE_SCHEDULE } from './fees.mjs';
import { buildRequirements } from './facilitator.mjs';

/**
 * The Desk: one institution's application desk.
 *
 * Orchestrates one paid submission end to end, in the x402 order:
 *   quote (tier-priced, metered per checklist item)
 *   -> facilitator verify
 *   -> deterministic validation against the published checklist
 *   -> facilitator settle
 *   -> verdict appended to the public log
 *   -> first-pass bounty paid out
 *   -> filer's first-pass record updated (drives its next tier)
 *
 * Every external leg is an injected interface (facilitator, verdictLog,
 * payout, tierStore, converter), so the whole desk runs locally on mocks and
 * goes live leg by leg as the Day-1 gate provides accounts (BUILD-LOG.md).
 */
export class Desk {
  constructor({ name, accountId, facilitator, verdictLog, payout, tierStore, converter, initialPoolTinybar = 0 }) {
    this.name = name;
    this.accountId = accountId;
    this.facilitator = facilitator;
    this.verdictLog = verdictLog;
    this.payout = payout;
    this.tierStore = tierStore;
    this.converter = converter;
    this._seenApplications = new Set(); // `${filerId}:${applicationId}` — first-pass tracking
    this.feesCollectedTinybar = 0;
    this.bountiesPaidTinybar = 0;
    // The desk pre-funds its bounty pool from its own float; fee-conversion
    // top-ups (the Uniswap leg) refill it over time.
    this.poolTinybar = initialPoolTinybar;
  }

  /** Price a submission for this filer and build the x402 requirements. */
  async quoteFor(filerId) {
    const record = await this.tierStore.getRecord(filerId);
    const quote = quoteFee(CHECKLIST.length, record);
    const feePayer = await this.facilitator.feePayer();
    const requirements = buildRequirements({
      payTo: this.accountId,
      amountTinybar: quote.totalTinybar,
      feePayer,
      description: `BerkasBenar submission fee: base + ${CHECKLIST.length} checklist items, tier ${quote.tier}`,
    });
    return { record, quote, requirements };
  }

  /**
   * Run one paid submission.
   * @param {{ filerId: string, application: object, paymentPayload: object }} args
   */
  async submit({ filerId, application, paymentPayload }) {
    const { record, quote, requirements } = await this.quoteFor(filerId);

    const verification = await this.facilitator.verify(paymentPayload, requirements);
    if (!verification.isValid) {
      return { ok: false, stage: 'verify', error: verification.invalidReason ?? 'payment_invalid', requirements };
    }

    const validation = validateApplication(application);
    const applicationId = application?.applicationId ?? '(missing applicationId)';
    const seenKey = `${filerId}:${applicationId}`;
    const isFirstSubmission = !this._seenApplications.has(seenKey);
    this._seenApplications.add(seenKey);
    const firstPass = validation.allPassed && isFirstSubmission;

    const settlement = await this.facilitator.settle(paymentPayload, requirements);
    if (!settlement.success) {
      return { ok: false, stage: 'settle', error: settlement.errorReason ?? 'settlement_failed', requirements };
    }
    this.feesCollectedTinybar += quote.totalTinybar;

    let bounty = null;
    if (firstPass) {
      const b = quoteBounty(record);
      const paid = await this.payout.pay({
        toAccountId: filerId,
        amountTinybar: b.amountTinybar,
        memo: `BerkasBenar first-pass bounty ${applicationId}`,
      });
      bounty = { amountTinybar: b.amountTinybar, txId: paid.txId };
      this.bountiesPaidTinybar += b.amountTinybar;
      this.poolTinybar -= b.amountTinybar;
    }

    const updatedRecord = await this.tierStore.recordAttempt(filerId, { firstPass });

    const verdict = {
      desk: this.name,
      filerId,
      applicationId,
      verdict: firstPass ? 'accepted-first-pass' : validation.allPassed ? 'accepted' : 'rejected',
      firstSubmission: isFirstSubmission,
      items: validation.items.map((i) => ({ id: i.id, pass: i.pass, detail: i.detail })),
      failedItems: validation.items.filter((i) => !i.pass).map((i) => i.id),
      fee: { totalTinybar: quote.totalTinybar, tier: quote.tier, lines: quote.lines },
      bounty,
      settlementTx: settlement.transaction,
      recordAfter: updatedRecord,
      at: new Date().toISOString(),
    };
    const logRef = await this.verdictLog.append(verdict);
    return { ok: true, verdict: { ...verdict, logSeq: logRef.seq, logRef: logRef.ref }, settlement };
  }

  /** Convert a tranche of collected fees into the pool (the Uniswap leg). */
  async topUpPool(trancheTinybar) {
    const amount = trancheTinybar ?? Math.floor(this.feesCollectedTinybar / 2);
    if (amount <= 0) return null;
    const result = await this.converter.convert({ assetIn: 'HBAR', amountIn: amount, assetOut: 'POOL' });
    this.poolTinybar += result.amountOut;
    return { ...result, poolTinybar: this.poolTinybar };
  }

  /** Public directory view: desk rules, filers and tiers, the verdict wall. */
  async directory() {
    const records = this.tierStore.allRecords ? await this.tierStore.allRecords() : {};
    return {
      desk: {
        name: this.name,
        accountId: this.accountId,
        checklist: publishedChecklist(),
        feeSchedule: FEE_SCHEDULE,
        feesCollectedTinybar: this.feesCollectedTinybar,
        bountiesPaidTinybar: this.bountiesPaidTinybar,
        poolTinybar: this.poolTinybar,
      },
      filers: Object.entries(records).map(([filerId, record]) => ({
        filerId,
        ...record,
        tier: tierForRecord(record),
      })),
      verdicts: this.verdictLog.entries(),
    };
  }
}
