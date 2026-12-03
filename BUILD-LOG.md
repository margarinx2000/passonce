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

### ENSv2 migration — DONE live (3 Dec 2026, later session)

Decision record: option (a) from the list above was taken — the ENS
leg moved to the ENSv2 Sepolia deployment. Option (b), the ~$8 mainnet
name, was NOT needed and Mantri's confirmation was never required; no
mainnet was touched and no real money moved (Sepolia ETH + MockUSDC
are faucet assets). The legacy client (`src/ens.mjs`) stays intact in
the tree; the v2 client lives alongside it and is selected with
`ENS_MODE=v2` (`.env` now carries that line).

Research (primary sources, verified on-chain before any code ran):
ENS docs deployment table for Sepolia ENSv2, cross-checked against
ensdomains/contracts-v2 @ `07e55a05` sources and live state reads.
ETH Registry `0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4`, ETH
Registrar `0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3`,
StandardRentPriceOracle `0x8196665d4ca7488b6474a9ec8e7d2719fb42263a`,
UserRegistryImpl `0x9bd8a88719068d09ecee662f36c0e3856708366a`,
PermissionedResolverImpl `0x115eb53f0c60696633855f90b138178fb40b2b2c`,
VerifiableFactory `0xda70306c98e97ece36f997a21368e53298572991`,
MockUSDC `0x240b0316df57887dbbe58b586508b19e633a14aa` (the registrar's
payment token; ETH is not accepted). Registrar facts read live:
MIN_COMMITMENT_AGE 60 s, MIN_REGISTER_DURATION 28 days, payment pulled
as ERC20 via transferFrom to beneficiary
`0x84D3a426D4E12E955d1DF95db0B24fe26afE39D3`. `berkasbenar` was
available on ENSv2; 1-year price 8.000021 USDC (premium 0). One dead
end documented for honesty: the deployed PublicResolverV2 gates name
writes on the legacy NameWrapper, so fresh v2 names cannot use it —
records live in a desk-owned PermissionedResolver proxy instead.

Code (commits `333d501`, `45f82db`, `551a4ea`, `9cd8a2a`, `2bbf77a`):

- `src/ens-v2.mjs` — ENSv2 client with the SAME surface as the legacy
  client, so `EnsTierStore` (unchanged logic, loud `EnsRecordMissing`
  refusal included), the setup scripts and the demo work unmodified.
  Registration flow: deploy the desk's UserRegistry + PermissionedResolver
  proxies via the VerifiableFactory (CREATE2, deployer+salt) -> setParent
  -> mint/approve MockUSDC -> commit -> poll this RPC's head timestamp
  until ripe -> register. Text writes are `setText(dnsEncodedName, key,
  value)` on the resolver proxy (batched via its multicall); reads are
  ENSIP-10 `resolve(name, text(node, key))`.
- `src/ens-factory.mjs` — `createEnsClientForMode` selects v1/v2;
  `src/config.mjs` gained `ensMode` (env `ENS_MODE`, default `v1`);
  `src/server.mjs` builds the tier store through the factory.
- `scripts/setup-ens-v2.mjs` — idempotent v2 setup (register, subnames,
  desk rules, filer records, read-back + `assertDeskRules`).
  `scripts/demo-ens.mjs` now defaults `ENS_MODE=v2`.

Three real bugs found and fixed during the live runs:

- `VerifiableFactory.predictProxyAddress` takes the DEPLOYER, not the
  implementation (the address is implementation-independent). The first
  prediction was a phantom; the UserRegistry proxy had actually
  deployed at `0x1A4F38aBAe8430C60D640FBB97Ba1cc8b26CfA42`. Fixed in
  `9cd8a2a` with an ABI parameter-name regression pin.
- `getRegisterPrice` returns a positional tuple in this viem version;
  destructuring `.base` off it printed NaN rent. Fixed in `9cd8a2a`.
- viem's ABI encoder mangles a raw `Uint8Array` passed to a `bytes`
  parameter (it emits comma-joined decimal text into the calldata; the
  RPC rejects it as invalid hex). This killed the first desk-rules
  multicall AFTER registration had already succeeded. The client now
  hex-encodes the DNS packet first (`dnsEncodedName`, commit `2bbf77a`,
  with a regression test asserting the encoded calldata is valid hex).

Live setup evidence (Sepolia, wallet
`0x3856bcd76E8DE9d224Fd6D7c5c2462283Cc3DC53`):

- Desk infra proxies: UserRegistry
  `0x1A4F38aBAe8430C60D640FBB97Ba1cc8b26CfA42`, PermissionedResolver
  `0x524a1Dee9e17401CcA851278b7807480D577f291`.
- Registration: commit tx
  `0x715e62938013ec29bdf07e349a2bd671739918aa200f236c4b5c9544fefcd025`,
  register tx
  `0x42b70c7fd7864ae56fb4f462f50c3fc30184021e4fb8e3b6eef6dafa3f1d2b6d`,
  rent 8,000,021 MockUSDC base units for 1 year. Infra transactions:
  resolver deploy
  `0x1be2e5c2872f1fb0f39f3a0aabd6b1c75ea777e9c72d5053a7c2ca9c8603071f`,
  setParent
  `0x73414e60c932efeab4a2d63436d38607ebff2e08fbcde1540ba0f939eb1640f9`,
  MockUSDC mint
  `0x67ef60043ba6297fec1b2a5662b7162e8af912314c9b73d5db21c87e1a071028`,
  approve
  `0x2c13b93ffde095c601a2054bd2e5916a2220c244d0cc7dbd9303b886a757d8cb`.
- Subnames: `careful.berkasbenar.eth` created in tx
  `0xa4845454f41a9e728e4bdad1a4bcf0a643dda3c5a16b41ff86cd1f095cda8c16`,
  `sloppy.berkasbenar.eth` in tx
  `0x0b9df057efd11d091f7c6ed40d612f2975d00110fb2a4180d4e55a344c4b269e`.
- Desk rules published in tx
  `0x5ce27bd9d2839bf1f161628920b61bb910ac0d2f0301f0c7e7f099b8c25efc5a`
  (checklist-hash, fee-schedule, hcs-topic `0.0.11710053`, pool-token)
  and verified by read-back through `assertDeskRules` — the same check
  the server runs at boot. Filer records initialised: careful tx
  `0x0bacbe8c39aee1424803fd3ed7c86c6a9063abda92df7e031ab16d09ec4e154d`,
  sloppy tx
  `0xbd27a474f9d7f7ab9d4d91c53e2b8122fcd12b1e20d5f47f7594e248447354ef`.

Full proof (`node scripts/demo-ens.mjs`, ENSv2 + Hedera testnet, all
17 expectations PASS):

- Desk rules read from ENS at boot: checklist hash
  `70d99485c081d6066cedc62dd78578c2892bc3e844556498d7b300cd3a3dbb66`,
  fee schedule base 20,000 + 10,000/item, bounty 5,000,000 tinybar,
  HCS topic `0.0.11710053` matching the live topic.
- Careful seeded to {2, 2} on ENS (seed tx
  `0xc73dfa59336e6ca58b054291760787ac76d1b9b9e5ee13551cbd3a27f03a0040`),
  read back as tier "standard".
- Sloppy, messy: rejected (5 items named), fee 100,000 tinybar at its
  ENS "new" tier, settlement `0.0.7162784@1796285316.544342624`,
  verdict at HCS seq 7; ENS record -> {1, 0}, tier "watched".
- Careful, clean: accepted-first-pass at standard pricing, fee
  100,000 tinybar, settlement `0.0.7162784@1796285339.026468371`,
  bounty 5,000,000 tinybar paid in tx
  `0.0.11682288@1796285343.691801165`, HCS seq 9; ENS record -> {3, 3},
  tier flips to "trusted".
- Careful, second clean filing: repriced from the ENS-read tier — fee
  50,000 tinybar, bounty 6,250,000 tinybar paid in tx
  `0.0.11682288@1796285381.746052782`, settlement
  `0.0.7162784@1796285379.823149655`, HCS seq 11; ENS record -> {4, 4}.
- Directory lists all 3 verdicts with filer records read from ENS.

Cross-check: the public resolution path converges — reading through
the deployed UniversalResolverV2
`0x24e1d8e068620b647ca097f961a61055f4f42d72` returns exactly the direct
resolver values for `berkasbenar.eth` (hcs-topic) and for
`careful.berkasbenar.eth` (attempts/first-passes = 4/4 after the demo).

Final balances: Sepolia wallet 49999999737361716 wei ETH and
91,999,979 MockUSDC base units (100 minted, 8,000,021 rent paid).
Hedera (mirror node): desk `0.0.11682288` 977.46530157 HBAR, careful
`0.0.11710035` 10.159 HBAR, sloppy `0.0.11710041` 9.9965 HBAR — the
desk's outflow matches the two bounties plus fees. `npm test`: 33/33
pass. Final ENS records: careful {4, 4} trusted, sloppy {1, 0} watched.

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

## Day 3 — 3 Dec 2026 (pulled forward from 5 Dec)

### Uniswap leg: implemented to the API-key boundary; live quote/swap
### blocked on the key, with the gateway's own answer as evidence

Code (commits `3e62da1`, plus the directory page in `6f8a4a1`):

- `src/swap.mjs` — the stub is gone. `UniswapTradingApiClient` implements
  the three calls the conversion leg needs (`/check_approval`, `/quote`,
  `/swap`) shaped against the gateway's own published OpenAPI spec
  (`GET https://trade-api.gateway.uniswap.org/v1/api.json`, HTTP 200,
  389,706 bytes, fetched keyless). `UniswapConverter` runs the full
  sequence: quote (AMM protocols only, so routing stays on the CLASSIC
  `/swap` path) -> approval when the API asks for one -> swap, signed
  and broadcast by an injectable executor (viem default). It refuses to
  fake the two things it cannot honestly do: the UniswapX `/order` flow
  (throws `SwapNotExecuted` naming the routing) and an unbroadcast swap
  (no executor configured -> `SwapNotExecuted` carrying the live quote +
  unsigned swap tx). `createConverter()` mirrors the other legs'
  factories; the server now builds its converter from `.env`
  (`CONVERTER_MODE`, default mock). Desk-shaped calls convert the
  operator's bridged EVM tranche (`UNISWAP_TRANCHE_AMOUNT_RAW`); the
  HBAR->Base bridge stays an explicit operator transfer, as the design
  doc's bridge note always said.
- Defaults: WETH -> USDC on Base (8453); Base Sepolia (84532) uses the
  same WETH predeploy and its USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`.
  Both chain ids are in the API's ChainId enum (read from the spec), so
  a no-real-money live run exists the moment a key does.
- `scripts/quote-uniswap.mjs` — the proof driver: quotes the configured
  pair through our own client; executes the swap when a funded desk EVM
  wallet is configured.
- Tests: `test/swap.test.mjs` adds 8 (request shape + headers, 401
  mapping, required-field refusal, approval-then-swap execution,
  no-executor honesty, UniswapX refusal, desk-tranche semantics,
  factory hard stop). Suite at that point: 41/41.

BLOCKER (precise, external): **there is no `UNISWAP_API_KEY` in `.env`
or in the process environment** (both checked by key name only), and
the Trading API authenticates every request with an `x-api-key`
header. Evidence, live from this session:

- Raw keyless `POST /v1/quote` (WETH -> USDC on Base, 0.001 WETH):
  HTTP 401 `{"errorCode":"Unauthorized","detail":"Unauthenticated api
  key or session","requestId":"32409a01b1f14336f8848cabb19d61a8"}`.
- The same attempt through our own client (`node
  scripts/quote-uniswap.mjs`, exit 2): HTTP 401, same errorCode/detail,
  requestId `ee40ca25b20fe125431f90a5d6d742df`.

So: no live quote response and no swap exist, and none were faked.
The remedy is an account step outside this repo: create a key at
developers.uniswap.org/dashboard, put it in `.env` as
`UNISWAP_API_KEY`, and the leg goes live with zero code changes —
quote first, and (with `BASE_DESK_PRIVATE_KEY` funded) the swap;
`UNISWAP_CHAIN_ID=84532` runs the identical path on Base Sepolia
faucet assets. A mainnet swap remains Mantri's confirmation per
MONEY-MAP step 3; this session moved no real money and touched no
mainnet. `FEEDBACK.md` (commit `8e2e533`) records the full experience
for the Uniswap prize, including this blocker.

### Directory page: live (commit `6f8a4a1`)

- `GET /` now serves a human-readable page to browsers (JSON as
  before for other clients; `/api/directory` is always JSON). A judge
  sees: the desk (account, ENS name, pool/fees/bounties), the
  published checklist + metered fee schedule, the filer table with
  ENS first-pass records and tiers, and the verdict wall.
- The wall is read back from the chain, not from the desk's memory:
  `src/hcsread.mjs` fetches topic messages from the mirror node and
  reassembles the SDK's chunked messages; `src/directory.mjs` renders.
  A mirror failure falls back to the local mirror, labelled on the
  page. Real bug found by the live smoke test: the mirror returns
  `chunk_info.initial_transaction_id` as an OBJECT, so chunk grouping
  must key on its contents — keyed on the object itself, no chunked
  verdict ever reassembled (page showed an empty wall while claiming
  the live source). Fixed, with the regression pinned in tests.
- Verified live against the real deployment (server booted on the
  Day-1/Day-2 `.env`): the page renders all 6 verdicts from the two
  live runs (HCS seq 1, 3, 5, 7, 9, 11 on topic `0.0.11710053`),
  `/api/directory` and the JSON root still answer 200, and
  `npm run demo` still passes the local spine.
- Tests: `test/directory.test.mjs` adds 7 (chunk reassembly in both
  chunk-id shapes, pagination, verdict filtering, HBAR formatting,
  page content + HashScan links, XSS escaping). **Suite: 48/48 pass.**

Still open after Day 3 (unchanged from Day 2): HCS-14 identities
(interface stub, SDK uninstallable in this sandbox), the stretch
filer-pays-filer pre-check leg, Mantri's narration + video, the
kickoff-dashboard prize re-verification, and the Uniswap API key
(account step above).

## Verified prize structure adjustments — 3 Dec 2026

Built against the VERIFIED Agentic Markets prize structure (top of
`~/workspace/ethglobal/PRIZES.md`, Medalist mirror crawled 3 Dec
08:25 UTC), which supersedes the ETHOnline-derived splits this build
was originally aimed at. Three adjustments:

### 1. Revenue & cost ledger on HCS (Hedera "Most Profitable Agent")

- `src/ledger.mjs`: ledger entries (`type: "ledger"`, kinds
  `fee-income` / `bounty-payout` / `network-fee` / `conversion`) are
  written to the SAME public topic as the verdicts,
  **0.0.11710053**, by an `HcsLedgerLog` injected into the Desk
  alongside the verdict log. `Desk.submit` books the settled fee on
  settle, the bounty plus the payout transfer's network fee on a
  first pass, and the verdict publication fee after the HCS append;
  `topUpPool` books conversions. The fees come from the transactions'
  own records (`HcsVerdictLog.append` and `HederaPayout.pay` now
  return `feeTinybar`, best-effort via `getRecord`).
- Measured live network fees (this run): chunked verdict publication
  **1,625,297 tinybar**, bounty transfer **203,588 tinybar**, one
  ledger entry **696,357 tinybar** (mirror `charged_tx_fee` for tx
  `0.0.11682288-1796286779-243020356`). A ledger entry does not book
  its own publication fee (infinite regress); the README says so.
- The directory page (server) gained a "Revenue & cost ledger"
  section, chain-read via `fetchHcsLedger` (`src/hcsread.mjs`), with
  earned/spent/net totals recomputed from the rows shown.
- **Live re-run of the full demo** (`node scripts/demo-ens.mjs`, all
  expectations PASS, including the new ledger assertions):
  - sloppy (record {1,0} → watched) messy filing rejected, fee
    150,000 tinybar, settlement `0.0.7162784@1796286777.626448488`,
    verdict at HCS seq 14; ENS record → {2,0}.
  - careful clean filing, first pass at standard pricing: fee
    100,000, settlement `0.0.7162784@1796286835.247489679`, bounty
    5,000,000 via `0.0.11682288@1796286851.003390282`, verdict seq 20;
    ENS record → {3,3} trusted.
  - careful second clean filing at trusted repricing: fee 50,000,
    settlement `0.0.7162784@1796286876.249943326`, bounty 6,250,000
    via `0.0.11682288@1796286884.035082824`, verdict seq 26; ENS
    record → {4,4}.
  - **10 ledger entries** landed at HCS seqs **13, 16, 17, 18, 19,
    22, 23, 24, 25, 28** (read back with `fetchHcsLedger`): 3×
    fee-income (150,000 + 100,000 + 50,000), 2× bounty-payout
    (5,000,000 + 6,250,000), 5× network-fee (3× 1,625,297 verdict
    publications + 2× 203,588 payout transfers). Totals: **earned
    300,000, spent 16,533,067, net −16,233,067 tinybar**.
  - Balances after (mirror node): desk 0.0.11682288 =
    97,716,822,551 tinybar; careful 0.0.11710035 = 1,027,000,000;
    sloppy 0.0.11710041 = 999,500,000.
  - Server page verified against the live deployment: `GET /`
    renders the ledger section from the chain with totals **0.003 /
    0.16533067 / −0.16233067 HBAR**.
- **Known qualification gap (not closed by this work):** the track
  requires revenue from counterparties other than the builder; all
  demo filers are still builder-operated. The ledger now makes the
  revenue auditable, but at least one filing paid from a
  non-builder account (PRIZES.md Plan A/B) is still owed.

### 2. Public live directory page (ENS qualification: working live demo)

- `docs/index.html` + `docs/directory.js`: a static version of the
  directory that reads EVERYTHING client-side — verdict wall, ledger
  and balances from the Hedera mirror node; desk rules and filer
  records from ENSv2 Sepolia via public-RPC `eth_call` (registry →
  resolver → ENSIP-10 `resolve`). No server, no keys, no CDN: the
  keccak-256 / namehash / DNS / minimal-ABI code is self-contained
  and unit-tested against viem (`test/static-page.test.mjs`),
  including a check that the page's embedded checklist hashes to the
  desk's published checklist hash; the page itself re-verifies that
  hash in the browser and says whether it matches.
- Live smoke of the exact browser code from Node: desk rules read
  (checklist hash `70d99485…`, fee schedule, topic, pool token),
  careful {4,4} trusted, sloppy {1,0} watched (pre-rerun values), 6
  verdicts reassembled, desk balance read.
- **Publishing state: PREPARED, NOT PUBLISHED.** This repo currently
  has no git remote and is not public. GitHub Pages needs the owner
  to make the repo public and enable Pages (source: `docs/` on the
  default branch). Per instructions this session did NOT make the
  repo public; everything is in place for a one-click enable.

### 3. README economic model (Hedera qualification)

- New `## Economic model` section in README.md: how the desk earns
  (metered x402 fees), what it spends (bounties, its own network
  fees, conversion), the tier ladder's price effects, the
  demo-period numbers from the live run above (including the
  deliberate deficit, stated plainly), and where every number can
  be verified (HashScan topic + account links, ENS name, directory
  URL placeholder).

Tests: **62/62 pass** (48 baseline + 4 ledger core + 2 desk ledger
integration + 1 directory ledger render + 7 static-page). Commits:
`589ccf7` ledger core, `600af9c` desk wiring + page section,
`cce0c5f` static page, `8972ad3` live-run fixes, plus this docs
commit.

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
7. **Uniswap leg (Day 3)**: the converter is implemented (see the Day-3
   section); what it still needs is `UNISWAP_API_KEY` in `.env` (an
   account step at developers.uniswap.org/dashboard — without it the
   gateway answers 401) and, for execution, a funded `BASE_DESK_PRIVATE_KEY`
   (Base Sepolia faucet assets suffice: `UNISWAP_CHAIN_ID=84532`). Base
   mainnet funding remains Mantri's step (MONEY-MAP.md step 3).

## Repo published (3 Dec 2026)

- **Repo:** https://github.com/margarinx2000/berkasbenar (public), pushed from
  this workspace; remote `main` = `b55f7be` at first push (this section's own
  commit follows on top).
- **Secret scan (hard gate, run before the push):** all 48 tracked files were
  scanned against the real `.env` values plus pattern checks (PEM blocks,
  mnemonics, long hex near KEY/SECRET labels). Result: **clean.** None of the
  private keys (desk, both filers, ENS owner, Base desk) and not the Uniswap
  API key appear in any tracked file; `.env` is gitignored and untracked. The
  only exact matches were public identifiers by design: testnet account and
  topic IDs, the ENS name, public RPC/facilitator URLs, the operator's public
  address, and published hashes (the checklist hash in this log; a keccak
  empty-input constant in a unit test).
- **Public rendering:** verified, the repo page returns HTTP 200 without
  authentication and the README (including the Economic model section) renders.
- **GitHub Pages:** NOT yet enabled. The shell's `gh` is unauthenticated, so
  Pages (source: `docs/` on `main`, `.nojekyll` already in place) will be
  switched on through the browser session instead.

## Project renamed: BerkasBenar -> PassOnce (3 Dec 2026)

- **Reason:** ETHGlobal is an international competition judged in English;
  the Indonesian name cost every judge a translation step. Mantri approved
  the rename on 3 Dec. The replacement name was collision-checked before
  adoption (PassOnce: no product or project found; the earlier favourite
  FirstPass was dropped because two permit/compliance hackathon projects
  already use it, and FileRight is a live filing-software company).
- **What did NOT change:** the Hedera desk account (0.0.11682288), the HCS
  topic (0.0.11710053) and its full history, the filer accounts, the
  Uniswap leg, and the old ENS name berkasbenar.eth, which stays
  registered and untouched with its records as they were.
- **New ENS registration (Sepolia ENSv2, same registry/registrar/wallet):**
  passonce.eth registered for 1 year. Commit tx
  0x47449148b9d318cd947fda3240a31eefd0be29588af7888a9c93be1456ad2909,
  register tx 0x3fb681dc62e25ebe3b9219962e95fd792605fd197f4816b36a80bd356b563133,
  rent 8,000,021 MockUSDC base units. The desk's ENSv2 infra is per-wallet,
  so passonce.eth reuses the same UserRegistry (0x1A4F38aBAe8430C60D640FBB97Ba1cc8b26CfA42)
  and PermissionedResolver (0x524a1Dee9e17401CcA851278b7807480D577f291) as
  berkasbenar.eth; the subname entries careful/sloppy therefore already
  existed in the shared registry, and their records were initialised under
  the new names (careful.passonce.eth init tx
  0x5ad4ee2b1c25f2b25500be9d3694c9aaa273cbb23ee87c855f7ae9581a326f63,
  sloppy.passonce.eth init tx
  0xa2860a61f32c31c618c7fc94b7b8aa9a27783861ae83ef12d33ee133265768f9).
- **Text-record keys renamed with the project:** the `berkasbenar.*` key
  namespace is now `passonce.*` (passonce.attempts / passonce.first-passes /
  passonce.checklist-hash / passonce.fee-schedule / passonce.hcs-topic /
  passonce.pool-token). Desk rules published on passonce.eth in tx
  0x392aa7f9cfbc6d5fb7221aa40b7c1932c965af906d9616d3678aa4d0ec532c50 and
  verified by the same assertDeskRules boot check the server runs.
- **One deliberate non-rename:** the VerifiableFactory `proxySalt` seed
  string in src/ens-v2.mjs still reads `berkasbenar:<purpose>:v1`. It is a
  frozen CREATE2 deployment constant, not a display name: it derives the
  addresses of the already-deployed infra proxies that hold every live
  record. Changing it would orphan the records. It is commented as such
  in the code.
- **Live proof re-run (scripts/demo-ens.mjs against passonce.eth), all
  expectations PASS:** desk rules read from ENS at boot; sloppy messy
  rejected (fee 100,000 tinybar at the new tier, settlement
  0.0.7162784@1796289597.524858880, verdict at HCS seq 30, record to
  {1, 0} watched); careful clean accepted first pass (fee 100,000,
  bounty 5,000,000 tinybar in tx 0.0.11682288@1796289642.563917429,
  settlement 0.0.7162784@1796289634.497413874, verdict seq 36, record to
  {3, 3} trusted); careful second filing repriced from ENS (fee 50,000,
  bounty 6,250,000 tinybar in tx 0.0.11682288@1796289670.059722523,
  settlement 0.0.7162784@1796289660.909947788, verdict seq 42, record to
  {4, 4}). Session ledger: 10 entries, earned 250,000 / spent 16,548,637
  tinybar. Cumulative topic ledger after this run (read back from the
  mirror node): 20 entries, earned 550,000, spent 33,081,704
  (bounties 22,500,000 + network fees 10,581,704), net -32,531,704
  tinybar; 12 verdicts on the wall. Balances after: desk
  976.87074924 HBAR, careful 10.381 HBAR, sloppy 9.994 HBAR. README's
  demo-period numbers updated to these cumulative verified figures.
- **Surfaces renamed:** README, FEEDBACK.md, docs/ static page (its live
  reads against passonce.eth smoke-tested from Node: rules, both filer
  records, topic all read correctly), package name, config defaults,
  .env (ENS_DESK_NAME=passonce.eth, DESK_NAME=passonce-desk), the
  narration script and the Wahyuni agent pack outside the repo. The
  GitHub repo itself is renamed berkasbenar -> passonce separately;
  GitHub Pages follows at https://margarinx2000.github.io/passonce/.

## External filer onboarded: wahyuni.passonce.eth (3 Dec 2026)

- **Why:** the Hedera "Most Profitable Agent" track requires revenue from
  a counterparty other than the builder. Wahyuni (a separate person, her
  own Hedera testnet account 0.0.11690858, funded independently with
  1,000 HBAR from the portal faucet) files one application from her own
  account, run by her own agent on her side; her key never leaves her
  machine.
- **Config:** config.mjs maps FILER_WAHYUNI_ACCOUNT_ID to the ENS label
  "wahyuni", same pattern as careful/sloppy; the account id lives in .env
  only.
- **ENS setup re-run (scripts/setup-ens-v2.mjs, idempotent):** created
  subname wahyuni.passonce.eth in the desk UserRegistry, tx
  0x9f566f8a17793e6f6f4d060645e10e264d86571ba04901ab29d6eea980525e69;
  initialised her filer record zeroed (attempts 0, first-passes 0), tx
  0x6f1293bf46b8bec7fe2a05d48016a6dc56ff381d9c56757b9cb7675e29134ba3.
  Desk rules republished (tx
  0xf0d74a5f9934a57951519cd9dc94fbd4f28eb3298860e0ad49a4f685eac4a1ac);
  careful {4, 4} and sloppy {1, 0} records untouched. Read back through
  EnsTierStore.getRecord(0.0.11690858): {attempts: 0, firstPasses: 0},
  no EnsRecordMissing. Tests 62/62.
- **Desk exposed for her filing window:** server running with
  TIER_MODE=ens, FACILITATOR_MODE=http, PAYOUT_MODE=hedera (ENS desk
  rules verified at boot), tunnelled at
  https://1b01622b67b742.app.lhr.life (localhost.run SSH reverse tunnel
  through the VM's HTTP egress proxy; the free-tier domain rotates
  periodically). Verified from outside: GET /checklist answers, and a
  no-payment POST /applications with x-filer-id 0.0.11690858 returns the
  402 quote priced from her ENS record (100,000 tinybar, tier new).
  The filing itself is hers to make.

## External filing settled: the counterparty loop closes (3 Dec 2026)

- Wahyuni's own agent filed application APP-WAHYUNI-001 from her account
  0.0.11690858 through the exposed desk (the first tunnel domain had
  rotated; the desk was re-verified live at the second domain before
  she filed). All eight checklist items passed on the first submission.
- Fee settlement: 100,000 tinybar from 0.0.11690858 to the desk,
  settled through the Blocky402 facilitator, tx
  0.0.7162784@1796299965.545174487 (SUCCESS on the mirror node).
- Bounty payout: 5,000,000 tinybar from the desk to 0.0.11690858, tx
  0.0.11682288@1796299977.154398052 (SUCCESS).
- Verdict published on HCS topic 0.0.11710053 at sequence 48
  (accepted-first-pass, firstSubmission true); ledger entries for the
  session at sequences 47 to 50.
- Cumulative ledger after her filing (24 ledger entries read back from
  the topic): earned 650,000 tinybar (seven settled fees, one of them
  from a counterparty other than the builder), spent 39,943,325
  tinybar (27,500,000 bounties + 12,443,325 network fees), net
  -39,293,325 tinybar. README economic model and the submission pack
  updated to these figures.
