# BerkasBenar — Build Log

Build window: 3–6 Dec 2026 (ETHGlobal Agentic Markets, From Scratch lane).
Submit before 7 Dec 00:00 WIB.

## Day 1 — 3 Dec 2026

### Done in this session (core loop, no live funds needed)

- Repo scaffold: plain Node ESM package, `.env` template, README skeleton.
- Published deterministic checklist + validator (with `node --test` tests).
- Fee schedule, tier ladder, per-item metering.
- Facilitator behind an interface: local mock (cryptographically verifies the
  filer's partial signature on the payment transaction, like the real
  facilitator does against the on-chain key) + Blocky402 HTTP client.
- Verdict log behind an interface: in-memory log + HCS testnet client.
- Bounty payout behind an interface: mock + Hedera testnet transfer client.
- Tier store behind an interface: in-memory store + ENS store stub with the
  integration points marked.
- Fee conversion behind an interface: mock + Uniswap stub with the
  integration points marked.
- Desk service (HTTP) with the x402-gated `POST /applications` endpoint.
- Filer agents: careful + sloppy profiles; end-to-end demo spine script.

### Stubbed / waiting on the live Day-1 gate

- Facilitator: local mock is the default. `HttpFacilitator` (Blocky402) is
  implemented; a live verify/settle round trip needs real testnet accounts
  (list below). The live `/supported` readout is already confirmed:
  `npm run supported` → `hedera:testnet` present, feePayer `0.0.7162784`.
- Verdict log: in-memory by default. `HcsVerdictLog` is code-complete and
  goes live when `HCS_TOPIC_ID` + the desk operator key exist.
- Payout: mock by default. `HederaPayout` is code-complete and goes live
  with `PAYOUT_MODE=hedera` + the desk account.
- Tier store: in-memory. `EnsTierStore` throws `NotConfigured` with the ENS
  integration points marked in `src/tiers.mjs` (Day 2 leg).
- Fee conversion: mock. `UniswapConverter` throws `NotConfigured` with the
  Trading API integration points marked in `src/swap.mjs` (Day 3 leg).
- Directory page: `GET /` serves the directory as JSON; the human-readable
  page is a Day-3 (5 Dec) polish item.

### Verification (3 Dec, this session)

- `npm test` → 10/10 pass (validator determinism, fee-band derivation,
  checklist hash stability, tier ladder, per-item metering, tier pricing).
- `npm run demo` → full spine over real HTTP, all expectations PASS:
  sloppy application rejected with exactly the 5 broken items named, fee
  metered at 100,000 tinybar (20,000 base + 8 × 10,000 items); fixed
  resubmission accepted with no bounty and repriced at the "watched" tier
  (150,000 tinybar); careful filer accepted first-pass and paid the
  5,000,000-tinybar bounty; fee conversion topped the pool up; all 3
  verdicts on the public wall.
- `npm start` smoke test: `GET /checklist` serves the published checklist
  (hash `70d99485…`), unpaid `POST /applications` returns 402 with a
  well-formed `PAYMENT-REQUIRED` header.
- One real bug found and fixed along the way: SDK 2.90's `hbarTransfers`
  is an `ObjectMap` with no `forEach`; the mock facilitator now reads it
  via `keys()`/`get()` (commit `f9cdee8`).

### Live Day-1 gate — DONE (3 Dec 2026, later session)

Accounts (Hedera testnet; private keys live only in `.env`, mode 600):

- Desk: `0.0.11682288` (portal account, 1,000 HBAR at start).
- Careful filer: `0.0.11710035`, created by `scripts/setup-live.mjs`
  (create tx `0.0.11682288@1796278486.875070672`), funded 10 HBAR.
- Sloppy filer: `0.0.11710041` (create tx
  `0.0.11682288@1796278519.083523706`), funded 10 HBAR.
- HCS verdict-log topic: `0.0.11710053` (create tx
  `0.0.11682288@1796278554.171792225`), desk as operator.

Two real bugs found and fixed on the way:

- SDK 2.90 removed `AccountBalanceQuery` (throws on execute); the setup
  script reads balances from the mirror node REST API instead.
- `PrivateKey.fromString()` mis-reads the portal's 0x-prefixed raw ECDSA
  key: it derives the wrong public key and every transaction fails
  precheck with INVALID_SIGNATURE. New `src/keys.mjs` `parsePrivateKey()`
  routes raw hex through `fromStringECDSA()`; wired into payout, verdict
  log, filer agent and the setup script (commit `8c37d41`). Verified: the
  `fromStringECDSA` public key matches `DESK_PUBLIC_KEY` in `.env`.

Step 1, isolated Blocky402 round trip (`scripts/live-roundtrip.mjs`,
commit `40a5fa0`): careful filer paid the desk's x402-gated endpoint
through the live HttpFacilitator; `/verify` + `/settle` succeeded.
Settlement tx `0.0.7162784@1796279214.413149099` — mirror node shows
SUCCESS, exactly 100,000 tinybar from `0.0.11710035` to the desk.

Step 2, full spine live (`scripts/demo-live.mjs`; `.env` flipped to
FACILITATOR_MODE=http, PAYOUT_MODE=hedera, HCS_TOPIC_ID set). All
expectations PASS, every leg on-chain:

- Sloppy, messy: rejected, 5 items named, fee 100,000 tinybar, settlement
  `0.0.7162784@1796279241.785128065`, verdict at HCS seq 1.
- Sloppy, fixed resubmission: accepted, no bounty, watched-tier fee
  150,000 tinybar, settlement `0.0.7162784@1796279273.952000879`, HCS
  seq 3.
- Careful, clean first submission: accepted-first-pass, settlement
  `0.0.7162784@1796279310.320002998`, bounty 5,000,000 tinybar paid by
  the desk in tx `0.0.11682288@1796279316.013542620` (mirror node:
  SUCCESS, desk -> careful exactly 5,000,000 tinybar), HCS seq 5.
- Verdict JSON exceeds the 1,024-byte HCS chunk limit, so the SDK chunks
  each verdict into 2 topic messages: verdicts occupy sequence pairs
  (1,2), (3,4), (5,6); the receipt ref points at the first chunk.
- Fee conversion leg in the live run still uses the mock converter
  (Uniswap leg is Day 3); fees collected 350,000 tinybar, pool topped up
  175,000 tinybar in desk accounting.

Balances after the live run (mirror node):

- Desk `0.0.11682288`: 977.66638346 HBAR.
- Careful `0.0.11710035`: 10.048 HBAR (10 funded, 0.002 fees paid,
  0.05 bounty received).
- Sloppy `0.0.11710041`: 9.9975 HBAR (10 funded, 0.0025 fees paid).

`npm test` after all changes: 10/10 pass.

Still stubbed after the gate: ENS tier store (Day 2) and the Uniswap
converter (Day 3), exactly as scheduled below.

## What the live Day-1 gate must provide

The code reads everything below from `.env` (mode 600, gitignored). Until
these exist, the corresponding legs run on their local mocks.

1. **Hedera testnet account for the desk** (portal.hedera.com signup +
   faucet):
   - `DESK_ACCOUNT_ID` — the desk's testnet account id (receives fees, pays
     bounties, operates the HCS topic).
   - `DESK_PRIVATE_KEY` — that account's ECDSA private key.
   - The account must hold faucet HBAR (testnet, free).
2. **Filer testnet accounts** (same portal route, one per demo filer):
   - Careful filer account id + private key (demo script env:
     `FILER_CAREFUL_ACCOUNT_ID`, `FILER_CAREFUL_PRIVATE_KEY`).
   - Sloppy filer account id + private key (demo script env:
     `FILER_SLOPPY_ACCOUNT_ID`, `FILER_SLOPPY_PRIVATE_KEY`).
   - Each filer account must hold a small amount of testnet HBAR to pay fees
     (the facilitator pays the transaction fee; the filer only needs the fee
     amount itself in HBAR).
3. **HCS verdict-log topic**:
   - `HCS_TOPIC_ID` — created with the desk account as operator once the
     account exists (a few lines with the Hiero SDK; the client in
     `src/verdictlog.mjs` is ready for the id).
4. **Facilitator fee payer** — no action needed: the desk reads `feePayer`
   live from `GET https://api.testnet.blocky402.com/supported` at boot
   (it can rotate; never hard-coded). `npm run supported` prints it.
5. **Payout token** — Day 1 pays bounties in HBAR (asset `0.0.0`). HTS testnet
   USDC is `0.0.429274`; paying bounties in it later additionally requires the
   desk account and each filer account to be token-associated with
   `0.0.429274` first.
6. **ENS (Day 2, Sepolia unless the kickoff dashboard says otherwise)**:
   - Desk ENS name + filer subnames, once the name decision lands (see
     MONEY-MAP.md step 2; a mainnet registration needs Mantri's confirmation
     and ~$8 — NOT part of this session).
7. **Uniswap leg (Day 3)**: Base wallet funding is Mantri's step
   (MONEY-MAP.md step 3); the converter interface in `src/swap.mjs` marks
   where the Trading API call drops in.
