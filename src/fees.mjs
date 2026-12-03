/**
 * Fee schedule, tier ladder, and per-item metering.
 *
 * The submission fee is NOT a flat charge: it is metered per checklist item
 * the desk validates (base + per-item), then adjusted by the filer's tier.
 * The receipt itemises every item's charge so the metering is auditable.
 *
 * Tiers derive from the filer's first-pass record (attempts, firstPasses) —
 * the record that, in the full product, lives on the filer's ENS name. The
 * desk reads the tier at submission time and prices from it:
 *
 *   tier      condition                          fee x   bounty x
 *   new       no submissions yet                 1.00    1.00
 *   trusted   rate >= 0.8 and attempts >= 3      0.50    1.25
 *   standard  rate >= 0.5                        1.00    1.00
 *   watched   rate <  0.5                        1.50    0.75
 *
 * All money amounts are tinybars (HBAR asset 0.0.0) as integers.
 */

export const FEE_SCHEDULE = {
  version: 1,
  asset: '0.0.0', // HBAR
  baseTinybar: 20_000, // 0.0002 HBAR desk handling base
  perItemTinybar: 10_000, // 0.0001 HBAR per checklist item validated
  baseBountyTinybar: 5_000_000, // 0.05 HBAR for a first-pass acceptance
};

export const TIERS = {
  new: { feeMultiplier: 1.0, bountyMultiplier: 1.0 },
  trusted: { feeMultiplier: 0.5, bountyMultiplier: 1.25 },
  standard: { feeMultiplier: 1.0, bountyMultiplier: 1.0 },
  watched: { feeMultiplier: 1.5, bountyMultiplier: 0.75 },
};

/** Tier name for a first-pass record. Pure and deterministic. */
export function tierForRecord(record) {
  const attempts = record?.attempts ?? 0;
  const firstPasses = record?.firstPasses ?? 0;
  if (attempts === 0) return 'new';
  const rate = firstPasses / attempts;
  if (attempts >= 3 && rate >= 0.8) return 'trusted';
  if (rate >= 0.5) return 'standard';
  return 'watched';
}

/**
 * Quote the metered fee for validating `itemCount` checklist items for a
 * filer with the given record. Returns the total plus the per-item itemised
 * lines that go on the receipt.
 */
export function quoteFee(itemCount, record) {
  const tier = tierForRecord(record);
  const { feeMultiplier } = TIERS[tier];
  const base = Math.round(FEE_SCHEDULE.baseTinybar * feeMultiplier);
  const perItem = Math.round(FEE_SCHEDULE.perItemTinybar * feeMultiplier);
  const lines = [
    { kind: 'base', label: 'Desk handling base', amountTinybar: base },
    ...Array.from({ length: itemCount }, (_, i) => ({
      kind: 'item',
      label: `Checklist item ${i + 1} validation`,
      amountTinybar: perItem,
    })),
  ];
  const totalTinybar = lines.reduce((s, l) => s + l.amountTinybar, 0);
  return { tier, feeMultiplier, lines, totalTinybar, asset: FEE_SCHEDULE.asset };
}

/** Bounty owed for a first-pass acceptance by a filer with the given record. */
export function quoteBounty(record) {
  const tier = tierForRecord(record);
  const { bountyMultiplier } = TIERS[tier];
  return {
    tier,
    bountyMultiplier,
    amountTinybar: Math.round(FEE_SCHEDULE.baseBountyTinybar * bountyMultiplier),
    asset: FEE_SCHEDULE.asset,
  };
}
