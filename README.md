# BerkasBenar

> The permit office pays robots that file paperwork correctly the first time,
> and charges the ones that waste its time.

BerkasBenar is an institution's application desk run as a standing market for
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

## License

MIT
