# PassOnce

> The permit office pays robots that file paperwork correctly the first time,
> and charges the ones that waste its time.

PassOnce is an institution's application desk run as a standing market for
filer agents:

- Submitting an application costs a small **x402 fee on Hedera testnet**,
  metered **per checklist item validated** (not a flat charge).
- The desk publishes a **deterministic validation checklist**. An application
  that passes every item on its **first submission** earns a **bounty** many
  times the fee, paid on-chain.
- Rejections earn nothing. Every verdict, with the failed items named, is
  written to a **public HCS log** (the rejection wall).
- Each filer's first-pass record sets its **tier**, which moves its fee and
  its bounty multiplier. The record lives on the filer's **ENS name** and the
  desk reads the tier from ENS at submission time; the desk's own checklist
  and fee schedule live as text records on the desk's ENS name.
- The desk converts a tranche of accumulated fee income into the bounty
  pool's payout token via a **Uniswap** swap.

## Quick start (local demo, no funds needed)

```sh
npm install
npm run demo
```

The demo runs the whole spine against a local mock facilitator and mock
payouts: a sloppy filer is rejected item by item (fee metered), resubmits a
fixed draft (accepted, no bounty: it was not a first pass), and a careful
filer passes first try and is paid the bounty.

To run the desk as a service:

```sh
npm start          # http://localhost:4021
```

Endpoints: `GET /checklist`, `POST /applications` (x402-gated),
`GET /verdicts`, `GET /` (directory as JSON).

## Architecture

```
filer agent ──x402 (PAYMENT-SIGNATURE)──▶ desk service ──verify/settle──▶ facilitator (Blocky402)
                                              │
                                              ├─ deterministic validator (published checklist)
                                              ├─ verdict log ──▶ HCS topic (public rejection wall)
                                              ├─ bounty payout ──▶ Hedera transfer to the filer
                                              ├─ tier store ──▶ ENS text records (Day 2)
                                              └─ fee converter ──▶ Uniswap swap into the pool (Day 3)
```

Every external leg sits behind an interface in `src/`, with a local mock and
a live implementation (or a loudly-marked integration stub), so the desk
runs end to end with no funds and goes live leg by leg:

| Module | Interface | Local | Live |
|---|---|---|---|
| `src/facilitator.mjs` | verify / settle | MockFacilitator (verifies the payer signature cryptographically) | HttpFacilitator → Blocky402 testnet |
| `src/verdictlog.mjs` | append verdict | MemoryVerdictLog | HcsVerdictLog (Hiero SDK topic submit) |
| `src/payout.mjs` | pay bounty | MockPayout | HederaPayout (testnet HBAR transfer) |
| `src/tiers.mjs` | first-pass record | MemoryTierStore | EnsTierStore (integration points marked, Day 2) |
| `src/ledger.mjs` | revenue/cost ledger | MemoryLedgerLog | HcsLedgerLog (same HCS topic as the verdicts) |
| `src/hcsread.mjs` | read the wall + books back | — | Hedera mirror node (chunk reassembly) |
| `src/swap.mjs` | convert fees | MockConverter | UniswapConverter (integration points marked, Day 3) |
| `src/checklist.mjs` + `src/validator.mjs` | the published checklist and its deterministic judge | — | — |
| `src/fees.mjs` | fee schedule, tier ladder, per-item metering | — | — |
| `src/desk.mjs` | orchestration | — | — |
| `src/server.mjs` | HTTP API (`/`, `/checklist`, `/verdicts`, `POST /applications`) | — | — |
| `src/filer.mjs` | filer agent (x402 client) | — | — |

## Payment flow

x402 v2, Hedera `exact` scheme, settled through Blocky402 on
`hedera:testnet`, fees in HBAR:

1. The filer POSTs an application without payment. The desk answers **402**
   with a `PAYMENT-REQUIRED` header: requirements priced from the filer's
   tier — a base plus a per-checklist-item charge (metering, not a flat fee).
2. The filer builds a partially signed `TransferTransaction` whose
   transaction id is generated under the facilitator's fee-payer account
   (read live from the facilitator's `/supported`; it can rotate) and
   retries with a `PAYMENT-SIGNATURE` header.
3. The desk asks the facilitator to **verify**, runs the deterministic
   validator, then asks the facilitator to **settle** (it co-signs as fee
   payer and submits; the filer needs the fee amount, not gas money).
4. The verdict is appended to the public log with every failed item named.
   A first-pass acceptance triggers the bounty payout and updates the
   filer's first-pass record, which reprices its next submission.

## Economic model

The desk is an agent with its own Hedera account
([0.0.11682288](https://hashscan.io/testnet/account/0.0.11682288)) that
both earns and spends, and it publishes its books: every economic event
below is written to the same public HCS topic as the verdicts
([topic 0.0.11710053](https://hashscan.io/testnet/topic/0.0.11710053),
messages with `type: "ledger"`), so the revenue and cost ledger can be
audited from the mirror node alone. The directory page (server-rendered
at `GET /`, or the static copy in `docs/`) reads the ledger back from
the chain and shows the running totals.

**How the desk earns.** Metered x402 submission fees, settled through
the Blocky402 facilitator in HBAR: a 20,000-tinybar handling base plus
10,000 tinybar per checklist item validated (8 items → 100,000 tinybar
at the standard tier). Fees are income from the filers who submit, and
each one is booked with its settlement transaction id.

**What the desk spends.**
- *First-pass bounties* — the big line: 5,000,000 tinybar (0.05 HBAR)
  base per application that passes every checklist item on its first
  submission, scaled by the filer's tier (below). Booked with the
  payout transaction id.
- *Its own input costs* — the Hedera network fees for the desk's own
  transactions: publishing a verdict to HCS (measured 1,630,087
  tinybar for a chunked verdict in the latest live run), the bounty transfer
  itself (204,188 tinybar), and the record lookups behind them. Each
  is booked as a `network-fee` entry naming the transaction that
  incurred it. Two honest exclusions: a ledger entry does not book its
  own publication fee (infinite regress — measured 696,357 tinybar
  ≈ 0.007 HBAR per entry, visible in the desk account's HashScan
  history), and ENS record writes are paid in Sepolia ETH gas by the
  ENS owner wallet, so they are not part of this HBAR ledger.
- *Fee conversion* — the desk converts a tranche of accumulated fee
  income into the bounty pool's payout token via a Uniswap swap
  (the Day-3 leg). A treasury move, booked as `conversion`, counted
  neither as revenue nor as cost.

**The tier ladder's effect on price.** A filer's first-pass record
(attempts, first passes) lives on its ENS subname and sets its tier;
the desk reads it at submission time:

| Tier | Condition | Fee | Bounty |
|---|---|---|---|
| new | no submissions yet | 1.0× | 1.0× |
| standard | first-pass rate ≥ 0.5 | 1.0× | 1.0× |
| trusted | rate ≥ 0.8 and attempts ≥ 3 | 0.5× | 1.25× |
| watched | rate < 0.5 | 1.5× | 0.75× |

Sloppy filers pay more per filing and earn less per success; proven
filers file at half price and earn a quarter more. The repricing is
visible in the demo: the careful filer's second filing is quoted from
its updated ENS record at 50,000 tinybar with a 6,250,000-tinybar
bounty, immediately after its first pass at 100,000 / 5,000,000.

**Demo-period numbers (live runs, 3 Dec 2026).** The desk pre-funds the
bounty pool with 0.1 HBAR of its own float, and in the demo period it
runs at a deliberate deficit. The live demo ran several times on
3 Dec (including the runs filmed for the demo video; every run wrote
to the same public topic, and the totals below are the cumulative
ledger read back from that topic after the last run): **earned
0.0195 HBAR** (nineteen settled fees) against **spent 0.93889379
HBAR** (60,000,000 tinybar of bounties + 33,539,379 tinybar of
network fees + 350,000 tinybar of conversion transfers), net
**−0.91939379 HBAR**. One of the fees came from
outside the builder: an independent filer's own agent filed from her
own Hedera testnet account (0.0.11690858) on 3 Dec, paid the 100,000
tinybar fee (settlement tx 0.0.7162784@1796299965.545174487), passed
all eight checklist items on the first submission, and received the
5,000,000 tinybar bounty (tx 0.0.11682288@1796299977.154398052);
verdict and ledger entries are on the topic at sequence 47 to 50.
That is the design, stated plainly rather than hidden: the
bounty is the institution paying for first-time-correct filings —
cheaper than staff re-processing rejected paperwork — and the fees
recover part of the cost. The ledger's job is to make that subsidy
explicit and auditable, per transaction.

**Where every number can be verified.**
- Verdicts + ledger: [HashScan topic 0.0.11710053](https://hashscan.io/testnet/topic/0.0.11710053)
  (also readable via the mirror node REST API).
- Desk account and its full transaction history:
  [HashScan account 0.0.11682288](https://hashscan.io/testnet/account/0.0.11682288).
- Desk rules and filer records: ENS name `passonce.eth` on Sepolia
  ENSv2 (text records `passonce.checklist-hash`,
  `passonce.fee-schedule`, `passonce.hcs-topic`,
  `passonce.pool-token`; filer records on `careful.` /
  `sloppy.passonce.eth` and `wahyuni.passonce.eth`).
- Public directory (live data, no server): `docs/` in this repo,
  published via GitHub Pages at
  https://margarinx2000.github.io/passonce/

## License

MIT
