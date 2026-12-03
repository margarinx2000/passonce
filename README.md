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

_(filled in as the build lands; see BUILD-LOG.md for the current state)_

## Payment flow

_(x402 v2 over Hedera testnet via the Blocky402 facilitator; see
BUILD-LOG.md)_

## License

MIT
