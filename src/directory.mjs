/**
 * The public directory page — the human-readable face of the desk.
 *
 * A judge opening GET / in a browser sees the whole story without running
 * anything: what the desk is, the checklist and fee schedule it judges
 * against (the same records published on its ENS name), the bounty pool,
 * every filer with the first-pass record read from its ENS name and the
 * tier that record buys, and the verdict wall — verdicts read back from
 * the public HCS topic when one is configured, so the wall is the chain's
 * own record, not the desk's say-so.
 *
 * Pure renderer: data in (Desk.directory() + optional HCS verdicts), HTML
 * out. Every interpolated value is escaped.
 */

import { summarizeLedger } from './ledger.mjs';

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const e = escapeHtml;

/** tinybar -> HBAR string, trailing zeros trimmed (100000 -> "0.001"). Sign-aware. */
export function formatHbar(tinybar) {
  let n = BigInt(tinybar ?? 0);
  const sign = n < 0n ? '-' : '';
  if (n < 0n) n = -n;
  const whole = n / 100_000_000n;
  const frac = (n % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '');
  return frac ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}

const hashscanTx = (txId) => {
  // Desk tx ids look like 0.0.11682288@1796285343.691801165; HashScan
  // resolves the timestamp form.
  const ts = String(txId).split('@')[1];
  return ts ? `https://hashscan.io/testnet/transaction/${ts}` : null;
};
const hashscanAccount = (id) => `https://hashscan.io/testnet/account/${id}`;
const hashscanTopic = (id) => `https://hashscan.io/testnet/topic/${id}`;

function txLink(txId) {
  if (!txId) return '';
  const url = hashscanTx(txId);
  return url ? ` <a href="${e(url)}">${e(txId)}</a>` : ` ${e(txId)}`;
}

function verdictBadge(verdict) {
  const cls = verdict === 'accepted-first-pass' ? 'ok' : verdict === 'accepted' ? 'mid' : 'bad';
  return `<span class="badge ${cls}">${e(verdict)}</span>`;
}

/**
 * @param {object} args
 * @param {object} args.directory   Desk.directory() output.
 * @param {Array}  [args.hcsVerdicts]  [{ seq, verdict }] read from the HCS
 *   topic via the mirror node; when present they are the wall (the local
 *   mirror in directory.verdicts is the fallback).
 * @param {Array}  [args.hcsLedger]  [{ seq, entry }] ledger entries read
 *   from the same HCS topic; when present they are the books (the local
 *   mirror in directory.ledger is the fallback).
 * @param {string} [args.hcsTopicId]
 * @param {string} [args.ensDeskName]  the desk's ENS name, when in ENS mode.
 * @param {string} [args.generatedAt]  ISO timestamp for the footer.
 */
export function renderDirectoryHtml({ directory, hcsVerdicts, hcsLedger, hcsTopicId = '', ensDeskName = '', generatedAt = new Date().toISOString() }) {
  const { desk, filers } = directory;
  const wall = hcsVerdicts ?? (directory.verdicts ?? []).map((entry) => ({ seq: entry.seq, verdict: entry.verdict }));
  const wallSource = hcsVerdicts
    ? `read live from HCS topic ${hcsTopicId} via the Hedera mirror node`
    : 'the desk\'s local mirror of the verdict log';
  const fs = desk.feeSchedule ?? {};

  // The books: chain-read ledger entries when available, else the desk's
  // local mirror. Totals are recomputed from the entries shown, so the
  // numbers on the page are always the numbers in the table.
  const ledgerRows = hcsLedger ?? (directory.ledger?.entries ?? []).map((s) => ({ seq: s.seq, entry: s.entry }));
  const ledgerTotals = summarizeLedger(ledgerRows.map((r) => r.entry));
  const ledgerSource = hcsLedger
    ? `read live from HCS topic ${hcsTopicId} via the Hedera mirror node`
    : 'the desk\'s local mirror of the ledger';
  const ledgerTable = ledgerRows.length
    ? `<table>
<tr><th>HCS seq</th><th>Kind</th><th>Amount (HBAR)</th><th>Counterparty</th><th>Transaction</th><th>Note</th></tr>
${[...ledgerRows].reverse().map(({ seq, entry: en }) => {
        const sign = en.kind === 'conversion' ? '↔' : en.direction === 'in' ? '+' : '−';
        return `<tr><td>${e(seq)}</td><td>${e(en.kind)}</td><td>${sign} ${e(formatHbar(en.amountTinybar))}</td><td>${en.counterparty ? `<code>${e(en.counterparty)}</code>` : '—'}</td><td>${en.txId ? txLink(en.txId) : '—'}</td><td>${e(en.note ?? '')}</td></tr>`;
      }).join('\n')}
</table>`
    : '<p>No ledger entries yet. The books open with the first paid submission.</p>';
  const convertedStat = ledgerTotals.convertedTinybar > 0
    ? `\n  <div class="stat"><b>${e(formatHbar(ledgerTotals.convertedTinybar))} HBAR</b>converted to pool</div>`
    : '';

  const filerRows = filers.length
    ? filers.map((f) => {
        const attempts = f.attempts ?? 0;
        const firstPasses = f.firstPasses ?? 0;
        const rate = attempts > 0 ? `${Math.round((firstPasses / attempts) * 100)}%` : '—';
        return `<tr><td>${e(f.filerId)}${f.ensName ? `<br><code>${e(f.ensName)}</code>` : ''}</td><td>${attempts}</td><td>${firstPasses}</td><td>${rate}</td><td><span class="badge tier">${e(f.tier)}</span></td></tr>`;
      }).join('\n')
    : '<tr><td colspan="5">No filers have a record yet.</td></tr>';

  const checklistItems = (desk.checklist?.items ?? [])
    .map((i) => `<li><code>${e(i.id)}</code> — ${e(i.label)}</li>`)
    .join('\n');

  const wallCards = wall.length
    ? [...wall].reverse().map(({ seq, verdict: v }) => {
        const failed = (v.failedItems ?? []).length
          ? `<div class="failed">Failed items: ${v.failedItems.map((i) => `<code>${e(i)}</code>`).join(' ')}</div>`
          : '';
        const bounty = v.bounty
          ? `<div>Bounty paid: <strong>${e(formatHbar(v.bounty.amountTinybar))} HBAR</strong>${txLink(v.bounty.txId)}</div>`
          : '<div>No bounty.</div>';
        return `<article class="card">
  <header>${verdictBadge(v.verdict)} <span class="seq">HCS seq ${e(seq)}</span></header>
  <div>Filer <code>${e(v.filerId)}</code> · application <code>${e(v.applicationId)}</code> · ${e(v.at ?? '')}</div>
  <div>Fee: ${e(formatHbar(v.fee?.totalTinybar))} HBAR (tier ${e(v.fee?.tier ?? '')}, metered per checklist item) · settlement${txLink(v.settlementTx)}</div>
  ${failed}
  ${bounty}
</article>`;
      }).join('\n')
    : '<p>No verdicts yet. The wall grows with every paid submission.</p>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PassOnce — the desk that pays filer agents for paperwork that passes on the first try</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 880px; padding: 0 1rem; line-height: 1.5; color: #1a1a1a; }
  h1 { font-size: 1.6rem; margin-bottom: .2rem; } h2 { margin-top: 2rem; }
  .sub { color: #555; margin-top: 0; }
  .grid { display: flex; gap: 1rem; flex-wrap: wrap; }
  .stat { border: 1px solid #ddd; border-radius: 8px; padding: .8rem 1rem; min-width: 150px; }
  .stat b { display: block; font-size: 1.25rem; }
  table { border-collapse: collapse; width: 100%; } td, th { border-bottom: 1px solid #e3e3e3; padding: .4rem .5rem; text-align: left; }
  .card { border: 1px solid #ddd; border-radius: 8px; padding: .8rem 1rem; margin: .6rem 0; }
  .card header { display: flex; justify-content: space-between; margin-bottom: .3rem; }
  .badge { border-radius: 999px; padding: .05rem .6rem; font-size: .85rem; border: 1px solid #999; }
  .badge.ok { background: #e2f5e2; } .badge.mid { background: #fdf3d8; } .badge.bad { background: #fbe3e3; } .badge.tier { background: #e8eefc; }
  .failed { color: #8a1f1f; } code { background: #f2f2f2; padding: 0 .3rem; border-radius: 4px; }
  footer { color: #666; font-size: .85rem; margin-top: 2.5rem; }
</style>
</head>
<body>
<h1>PassOnce</h1>
<p class="sub">The permit office pays robots that file paperwork correctly the first time, and charges the ones that waste its time.</p>

<h2>The desk</h2>
<p>Desk <strong>${e(desk.name)}</strong>${ensDeskName ? ` · ENS name <code>${e(ensDeskName)}</code> (Sepolia ENSv2)` : ''} · Hedera testnet account <a href="${e(hashscanAccount(desk.accountId))}">${e(desk.accountId)}</a>${hcsTopicId ? ` · verdict log <a href="${e(hashscanTopic(hcsTopicId))}">HCS topic ${e(hcsTopicId)}</a>` : ''}</p>
<p>The rules this desk judges against are published as text records on its ENS name (checklist hash, fee schedule, HCS topic, pool token); the desk re-reads them at boot and refuses to serve if they diverge from the code it runs.</p>
<div class="grid">
  <div class="stat"><b>${e(formatHbar(desk.poolTinybar))} HBAR</b>bounty pool</div>
  <div class="stat"><b>${e(formatHbar(desk.feesCollectedTinybar))} HBAR</b>fees collected</div>
  <div class="stat"><b>${e(formatHbar(desk.bountiesPaidTinybar))} HBAR</b>bounties paid</div>
</div>

<h2>Checklist &amp; fees</h2>
<p>Checklist hash <code>${e(desk.checklist?.hash ?? '')}</code>. A submission fee is metered per item validated, not flat: base ${e(formatHbar(fs.baseTinybar))} HBAR + ${e(formatHbar(fs.perItemTinybar))} HBAR per item. A first-pass acceptance pays a bounty of ${e(formatHbar(fs.baseBountyTinybar))} HBAR, scaled by the filer's tier.</p>
<ul>
${checklistItems}
</ul>

<h2>Filers</h2>
<p>Each filer's first-pass record lives on its ENS subname; the desk reads the tier from ENS at submission time and prices from it. No record, no service.</p>
<table>
<tr><th>Filer</th><th>Attempts</th><th>First passes</th><th>First-pass rate</th><th>Tier</th></tr>
${filerRows}
</table>

<h2>Verdict wall</h2>
<p>Every verdict the desk has issued, ${e(wallSource)}.</p>
${wallCards}

<h2>Revenue &amp; cost ledger</h2>
<p>The desk's public books for the demo period, ${e(ledgerSource)}. The desk earns metered x402 fees and pays its own way: first-pass bounties, and the Hedera network fees for publishing verdicts and moving money. Every amount below names the on-chain transaction it came from. (Each ledger entry's own publication fee, 696,357 tinybar ≈ 0.007 HBAR in the live run, is not self-recorded; it is visible in the desk account's HashScan history.)</p>
<div class="grid">
  <div class="stat"><b>${e(formatHbar(ledgerTotals.earnedTinybar))} HBAR</b>earned (fees in)</div>
  <div class="stat"><b>${e(formatHbar(ledgerTotals.spentTinybar))} HBAR</b>spent (bounties + network fees)</div>
  <div class="stat"><b>${e(formatHbar(ledgerTotals.netTinybar))} HBAR</b>net</div>${convertedStat}
</div>
${ledgerTable}

<footer>
<p>Data: desk directory + filer records read from ENS + verdicts from ${e(wallSource)}. Machine-readable version: <a href="/api/directory">/api/directory</a>. Generated ${e(generatedAt)}.</p>
</footer>
</body>
</html>`;
}
