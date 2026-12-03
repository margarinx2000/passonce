/**
 * Tier store interface — where a filer's first-pass record lives.
 *
 * A record is { attempts, firstPasses }. The desk reads it at submission
 * time to price the filer's fee and bounty multiplier (see fees.mjs), and
 * writes it back after every verdict.
 *
 * Implementations:
 *  - MemoryTierStore: in-memory, for the local demo and tests.
 *  - EnsTierStore: the product form. The record lives as text records on the
 *    filer's ENS name (subname under the desk's parent name), e.g.
 *      berkasbenar.attempts      = "7"
 *      berkasbenar.first-passes  = "6"
 *    and the desk's own rules live on the desk's name:
 *      berkasbenar.checklist-hash, berkasbenar.fee-schedule,
 *      berkasbenar.hcs-topic, berkasbenar.pool-token
 *    Remove ENS and the product breaks: no record, no tier, worst pricing.
 *
 *    INTEGRATION POINTS (Day 2, Sepolia first):
 *    - Reads: resolve the filer's name with the ENSv2 SDK / a Sepolia
 *      resolver contract call and read the two text records above.
 *    - Writes: the desk (owner of the parent name) updates the filer's
 *      subname text records after each verdict — a resolver setText call
 *      signed by the desk's ENS owner key.
 *    - Until those land, EnsTierStore throws NotConfigured rather than
 *      silently falling back, so a misconfigured deployment is loud.
 */

export class NotConfigured extends Error {}

export class MemoryTierStore {
  constructor() {
    this._records = new Map();
  }

  async getRecord(filerId) {
    return { ...(this._records.get(filerId) ?? { attempts: 0, firstPasses: 0 }) };
  }

  async recordAttempt(filerId, { firstPass }) {
    const rec = await this.getRecord(filerId);
    rec.attempts += 1;
    if (firstPass) rec.firstPasses += 1;
    this._records.set(filerId, rec);
    return { ...rec };
  }

  allRecords() {
    return Object.fromEntries([...this._records].map(([k, v]) => [k, { ...v }]));
  }
}

export class EnsTierStore {
  /**
   * @param {{ deskEnsName: string, filerNameFor: (filerId: string) => string }} opts
   */
  constructor({ deskEnsName, filerNameFor }) {
    this.deskEnsName = deskEnsName;
    this.filerNameFor = filerNameFor;
    // INTEGRATION POINT: construct the ENSv2/Sepolia resolver client here
    // (desk ENS owner key from .env: ENS_OWNER_PRIVATE_KEY, never committed).
  }

  async getRecord(_filerId) {
    // INTEGRATION POINT: resolver text-record reads for
    // "berkasbenar.attempts" / "berkasbenar.first-passes" on the filer's name.
    throw new NotConfigured(
      'EnsTierStore reads are not wired yet (Day 2 ENS leg); use MemoryTierStore until then',
    );
  }

  async recordAttempt(_filerId, _outcome) {
    // INTEGRATION POINT: resolver setText writes, signed by the desk's ENS
    // owner key, updating the two counters on the filer's subname.
    throw new NotConfigured(
      'EnsTierStore writes are not wired yet (Day 2 ENS leg); use MemoryTierStore until then',
    );
  }
}
