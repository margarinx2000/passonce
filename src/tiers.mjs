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
 *    filer's ENS name (subname under the desk's parent name):
 *      berkasbenar.attempts      = "7"
 *      berkasbenar.first-passes  = "6"
 *    and the desk's own rules live on the desk's name:
 *      berkasbenar.checklist-hash, berkasbenar.fee-schedule,
 *      berkasbenar.hcs-topic, berkasbenar.pool-token
 *    Remove ENS and the product breaks: a filer with no ENS record cannot be
 *    priced at all (EnsRecordMissing), and the desk refuses to boot when its
 *    own published rules cannot be read back from its ENS name or do not
 *    match the code it is running (assertDeskRules). There is no silent
 *    fallback to local copies anywhere in this store.
 */

export class NotConfigured extends Error {}
export class EnsRecordMissing extends Error {}

export const FILER_TEXT_KEYS = {
  attempts: 'berkasbenar.attempts',
  firstPasses: 'berkasbenar.first-passes',
};

export const DESK_TEXT_KEYS = {
  checklistHash: 'berkasbenar.checklist-hash',
  feeSchedule: 'berkasbenar.fee-schedule',
  hcsTopic: 'berkasbenar.hcs-topic',
  poolToken: 'berkasbenar.pool-token',
};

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

function parseCounter(raw, key, name) {
  if (!/^\d+$/.test(raw)) {
    throw new EnsRecordMissing(
      `ENS text record ${key} on ${name} is not a non-negative integer: ${JSON.stringify(raw)}`,
    );
  }
  return Number(raw);
}

export class EnsTierStore {
  /**
   * @param {object} opts
   * @param {string} opts.deskEnsName - the desk's ENS name (parent of the filer subnames).
   * @param {(filerId: string) => string} opts.filerNameFor - maps a filer id to its ENS name.
   * @param {object} opts.client - ENS client with readText/setTexts
   *   (src/ens.mjs createEnsClient, src/ens-v2.mjs createEnsV2Client, or
   *   the mode-switching factory in src/ens-factory.mjs; injected so
   *   tests can use a fake).
   * @param {string[]} [opts.knownFilerIds] - filers the directory lists.
   */
  constructor({ deskEnsName, filerNameFor, client, knownFilerIds = [] }) {
    if (!deskEnsName) throw new NotConfigured('EnsTierStore needs deskEnsName');
    if (typeof filerNameFor !== 'function') throw new NotConfigured('EnsTierStore needs filerNameFor');
    if (!client) throw new NotConfigured('EnsTierStore needs an ENS client');
    this.deskEnsName = deskEnsName;
    this.filerNameFor = filerNameFor;
    this.client = client;
    this.knownFilerIds = knownFilerIds;
  }

  async getRecord(filerId) {
    const name = this.filerNameFor(filerId);
    const [attemptsRaw, firstPassesRaw] = await Promise.all([
      this.client.readText(name, FILER_TEXT_KEYS.attempts),
      this.client.readText(name, FILER_TEXT_KEYS.firstPasses),
    ]);
    if (attemptsRaw === null || firstPassesRaw === null) {
      throw new EnsRecordMissing(
        `filer ${filerId} has no first-pass record on ENS name ${name} ` +
          `(attempts=${JSON.stringify(attemptsRaw)}, first-passes=${JSON.stringify(firstPassesRaw)}); ` +
          'register the filer (scripts/setup-ens.mjs) before it can submit',
      );
    }
    return {
      attempts: parseCounter(attemptsRaw, FILER_TEXT_KEYS.attempts, name),
      firstPasses: parseCounter(firstPassesRaw, FILER_TEXT_KEYS.firstPasses, name),
    };
  }

  async recordAttempt(filerId, { firstPass }) {
    const rec = await this.getRecord(filerId);
    rec.attempts += 1;
    if (firstPass) rec.firstPasses += 1;
    const name = this.filerNameFor(filerId);
    // One batched resolver write (multicall under the hood) so the two
    // counters can never end up half-updated on chain.
    await this.client.setTexts(name, [
      [FILER_TEXT_KEYS.attempts, String(rec.attempts)],
      [FILER_TEXT_KEYS.firstPasses, String(rec.firstPasses)],
    ]);
    return { ...rec };
  }

  /** Directory view: records for the known filers that actually have one on ENS. */
  async allRecords() {
    const out = {};
    for (const filerId of this.knownFilerIds) {
      try {
        out[filerId] = await this.getRecord(filerId);
      } catch (err) {
        if (!(err instanceof EnsRecordMissing)) throw err;
        // A known filer without an ENS record is simply not listed yet;
        // pricing it would still fail loudly in getRecord.
      }
    }
    return out;
  }

  /**
   * Read the desk's own published rules from its ENS name. Throws
   * EnsRecordMissing when any rule record is absent: the desk's rules live
   * on the name, and a desk that cannot read them back must not operate.
   */
  async getDeskRules() {
    const entries = Object.entries(DESK_TEXT_KEYS);
    const values = await Promise.all(entries.map(([, key]) => this.client.readText(this.deskEnsName, key)));
    const rules = {};
    entries.forEach(([field, key], i) => {
      if (values[i] === null) {
        throw new EnsRecordMissing(
          `desk rule ${key} is not set on ENS name ${this.deskEnsName}; publish the desk rules (scripts/setup-ens.mjs) first`,
        );
      }
      rules[field] = values[i];
    });
    try {
      rules.feeSchedule = JSON.parse(rules.feeSchedule);
    } catch {
      throw new EnsRecordMissing(
        `desk rule ${DESK_TEXT_KEYS.feeSchedule} on ${this.deskEnsName} is not valid JSON`,
      );
    }
    return rules;
  }

  /**
   * Boot-time guard: the rules published on the desk's ENS name must match
   * the checklist and fee schedule this process is actually running. Any
   * divergence (or a missing record) throws, so the desk never silently
   * judges filings against unpublished or stale rules.
   */
  async assertDeskRules({ checklistHash, feeSchedule }) {
    const rules = await this.getDeskRules();
    if (rules.checklistHash.toLowerCase() !== String(checklistHash).toLowerCase()) {
      throw new Error(
        `ENS checklist hash mismatch: ${this.deskEnsName} publishes ${rules.checklistHash}, ` +
          `this desk runs ${checklistHash}. Refusing to operate on unpublished rules.`,
      );
    }
    const published = rules.feeSchedule;
    for (const field of ['version', 'asset', 'baseTinybar', 'perItemTinybar', 'baseBountyTinybar']) {
      if (published[field] !== feeSchedule[field]) {
        throw new Error(
          `ENS fee schedule mismatch on ${this.deskEnsName}: ${field} is ${JSON.stringify(published[field])}, ` +
            `this desk runs ${JSON.stringify(feeSchedule[field])}. Refusing to operate on unpublished rules.`,
        );
      }
    }
    return rules;
  }
}
