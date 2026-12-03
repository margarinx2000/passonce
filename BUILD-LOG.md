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

## Day 2 — 3 Dec 2026 (pulled forward from 4 Dec)

### ENS leg: implemented in full, live run blocked on Sepolia funds

Code (all in the working tree; see the environment note at the bottom):

- `src/ens.mjs` — ENS client for the Sepolia LEGACY (ENSv1) deployment
  (the fallback the design doc names: standard text records on Sepolia).
  Official addresses from docs.ens.domains/learn/deployments: registry
  `0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e`, registrar controller
  `0xfb3cE5D01e0f33f41DbB39035dB9745962F1f968`, public resolver
  `0xE99638b40E4Fff0129D56f03b55b6bbC4BBE49b5`. Built on viem: registry ->
  resolver -> text() reads, setText writes, batched writes through the
  resolver's multicall, subname creation, and the controller's
  commit -> wait -> register flow (commitment simulated by eth_call
  before any transaction is sent).
- `src/tiers.mjs` — `EnsTierStore` is real now. `getRecord` reads
  `berkasbenar.attempts` / `berkasbenar.first-passes` from the filer's
  subname at submission time; a missing, partial or malformed record
  throws `EnsRecordMissing` (no record, no pricing — the desk 500s rather
  than guessing). `recordAttempt` writes both counters back in ONE
  batched resolver transaction. `getDeskRules` reads the desk's rules
  (`berkasbenar.checklist-hash`, `berkasbenar.fee-schedule`,
  `berkasbenar.hcs-topic`, `berkasbenar.pool-token`) from the desk's
  name; `assertDeskRules` throws when they are absent or diverge from
  the running checklist/fee schedule.
- Wiring: `TIER_MODE=ens` in config/server selects the ENS store (filer
  ids map to `careful.` / `sloppy.` subnames of the desk name). The
  server runs `assertDeskRules` before listening and exits fatally on a
  mismatch. `Desk.directory()` awaits `allRecords()`.
- `scripts/setup-ens.mjs` — idempotent registration + publication:
  funds gate, name registration, subnames, desk rules, initial filer
  records, read-back + boot check. `scripts/demo-ens.mjs` — the full
  spine with ENS active: desk rules read from ENS, careful seeded to
  {2, 2} (standard), sloppy rejected, careful first-pass at standard
  pricing, ENS record flips to {3, 3} (trusted), second careful filing
  repriced by the ENS-read tier (fee 50,000, bounty 6,250,000 tinybar).
- Tests: `test/tiers.test.mjs` adds 11 tests against a fake ENS client
  (record parsing, loud refusal on missing/partial/malformed records,
  write-back, directory listing, desk-rules match/mismatch). Suite:
  21/21 pass.

Verified by free on-chain reads (no funds needed): `berkasbenar` is
available on Sepolia; 1-year rent is 3,125,000,000,003,490 wei
(~0.003125 ETH); minCommitmentAge is 60 s; the throwaway ENS owner
wallet is `0x3856bcd76E8DE9d224Fd6D7c5c2462283Cc3DC53` (key in `.env`
only, referenced by name: ENS_OWNER_PRIVATE_KEY).

BLOCKER — the wallet holds 0 Sepolia ETH and no faucet route works from
this VM, so nothing is registered yet and the live ENS proof has NOT
run. `node scripts/setup-ens.mjs` stops at its funds gate with exactly
this message (exit 2). Faucet routes tried from this environment:

- pk910 PoW faucet (sepolia-faucet.pk910.de): protocol fully mapped
  (POST /api/startSession -> WS /ws/pow CryptoNight mining ->
  /api/claimReward), but session start requires a token from pk910's
  custom captcha — an obfuscated browser-fingerprint challenge served
  as eval'd JS. It cannot be produced from a CLI-only sandbox (and the
  challenge text explicitly asks faucet farmers to stop).
- RockX (403 from this IP), Stakely (reCAPTCHA), Ankr (403),
  sepoliafaucet.com / Alchemy (sign-in wall), GetBlock (login +
  Turnstile), Chainstack (faucet page gone), BlastAPI (service
  discontinued), Chainlink (interactive wallet-connect flow only),
  QuickNode (requires the destination address to already hold mainnet
  ETH — a fresh throwaway wallet has none).

Unblock path: fund `0x3856bcd76E8DE9d224Fd6D7c5c2462283Cc3DC53` with
~0.02 Sepolia ETH from any browser session (pk910 mining takes a few
minutes in a real browser), then run `node scripts/setup-ens.mjs` and
`node scripts/demo-ens.mjs`. No mainnet, no real money involved.

### Live run — 3 Dec 2026 (later session): wallet funded, registration
### proven impossible on the Sepolia legacy deployment

The wallet was funded with exactly 0.05 Sepolia ETH (faucet tx
`0x2e78b5c0bfbc1951a27b90e4c5aaabe6b0a59367f0455228f28e15fdfa71cbd7`,
receipt success, balance verified by RPC read). `setup-ens.mjs` then
ran past its funds gate — and the run found two client bugs and one
hard external blocker.

Bug 1 (fixed, `src/ens.mjs`): the client encoded the OLD
`Registration` struct (`bool reverseRecord`, `uint16
ownerControlledFuses`). The controller actually deployed at
`0xfb3cE5D0…` (Sourcify-verified ETHRegistrarController, solc 0.8.26)
uses `uint8 reverseRecord` and a trailing `bytes32 referrer`, first
field `label`. The wrong struct produced a wrong function selector,
so the `makeCommitment` eth_call reverted with empty data before any
transaction. Struct corrected to the deployed ABI.

Bug 2 (fixed, `src/ens.mjs`): the fixed wall-clock sleep after commit
(minAge + 5 s, then + 30 s) lost the race twice — `register` reverted
`CommitmentTooNew` (error 0x74480cc9; decoded args showed only 48 s
elapsed on-chain against the 60 s minimum) because the public RPC's
chain head lags wall-clock. The sleep is now a poll of the SAME RPC's
head block timestamp until the commitment is provably ripe.

Hard blocker (external, definitive): with a ripe commitment in place,
`register` reverts with EMPTY revert data inside `base.register` —
the base registrar's `onlyController` bare require. Direct state
reads (cross-checked on two independent publicnode endpoints):

- `controllers(0xfb3cE5D0…)` on the base registrar
  `0x57f1887a8BF19b14fC0dF6Fd9B2acc9Af147eA85` (Sourcify-verified
  BaseRegistrarImplementation) returns **false**: the documented
  Sepolia legacy controller was never authorized on the base
  registrar, so its `register()` can never succeed.
- The controller's own constructor args (creation tx
  `0x2bc4c5ab8175159797f871b406374e6250bdfadb50679f12a1898700c9ec83a4`)
  confirm base = `0x57f1887a…`, minCommitmentAge 60, maxCommitmentAge
  86400, reverse registrar `0xA0a1AbcD…` — the wiring gap is in the
  deployment, not in this client.
- The base registrar's `owner()` is `0xf2ece44980778966b8a0FccB3A9E339440f6e045`
  (the ENSv2 ETHRenewerV1 contract); only that owner could call
  `addController`. No user-side route exists.
- No fallback TLD either: the legacy registry's `test` node owner is
  the zero address (no FIFS registrar on this deployment).

State after the attempts: 4 commit transactions broadcast and mined
from the ENS wallet (nonces 0–3, one per attempt); every `register`
failed at pre-broadcast simulation, so no register tx was ever sent;
`berkasbenar.eth` remains unregistered (registry owner = zero
address, verified); wallet balance 49999999989270790 wei. Because the
registration cannot happen, `scripts/demo-ens.mjs` could NOT run —
the full ENS+Hedera spine remains proven only against the fake ENS
client in tests (21/21 pass, re-run after the fixes above).

Data-integrity note: wide-range `eth_getLogs` queries through this
sandbox's publicnode route returned fabricated entries (transaction
hashes that do not exist on Sepolia). Every conclusion above rests on
direct state reads cross-checked across two endpoints plus Sourcify,
never on log scans.

Decision needed (not taken here): the live ENS proof needs a
different substrate — (a) the ENSv2 Sepolia registrar (names live in
the v2 registry `0xd4ebcbbd…`; ens.mjs/tiers.mjs would need rework),
(b) a mainnet ENS name (~$8, Mantri's confirmation per MONEY-MAP), or
(c) keep the leg as implemented-and-tested code with the live run
documented as blocked by the ENS testnet deployment itself.

### HCS-14: interface stub only — tooling blocked, nothing registered

`src/hcs14.mjs` defines the identity-provider interface the desk will
consume and throws `Hcs14NotConfigured`. The reference tooling
(@hashgraphonline/standards-sdk) could not be installed in this
environment: npm extraction corrupted repeatedly (tar EPERM errors,
0-byte files) and the sandbox's exec write gate (below) prevents a
clean retry. No UAIDs were derived or registered, and no look-alike
identifiers were hand-rolled. When the SDK installs cleanly, wire its
HCS-14 UAID builder behind `createHcs14IdentityProvider`.

### Environment note (3 Dec, this session)

Mid-session the sandbox began denying ALL exec-side file writes
(EPERM on open() for writes: git object writes, npm logs, tar
extraction, plain node writeFileSync — reads unaffected; the file
tools used to author these changes operate outside that gate). Two
consequences: (1) the standards-sdk install above; (2) the Day-2
commits could not be created from this session. The changes are in the
working tree; the intended commit sequence is:

1. feat: ENS client for Sepolia (viem) and a real EnsTierStore
   (src/ens.mjs, src/tiers.mjs, package.json, package-lock.json)
2. feat: TIER_MODE=ens wiring with a boot-time ENS rules check
   (src/config.mjs, src/server.mjs, src/desk.mjs)
3. test: EnsTierStore read/write/fallback behavior (test/tiers.test.mjs)
4. feat: ENS setup + ENS-active live demo scripts; HCS-14 interface stub
   (scripts/setup-ens.mjs, scripts/demo-ens.mjs, src/hcs14.mjs,
   .env.example)
5. docs: build log Day-2 section (BUILD-LOG.md)

Still stubbed after Day 2: the Uniswap converter (Day 3, as scheduled)
and HCS-14 (above).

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
