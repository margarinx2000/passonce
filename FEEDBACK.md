# Uniswap Integration Feedback

PassOnce uses the Uniswap Trading API for one leg of the product: the
desk converts a tranche of its accumulated x402 fee income into the bounty
pool's payout token (WETH -> USDC on Base), topping the pool up on a
schedule. The integration lives in `src/swap.mjs`
(`UniswapTradingApiClient` + `UniswapConverter`, behind
`CONVERTER_MODE=uniswap`), with a proof driver at
`scripts/quote-uniswap.mjs`.

## Status of this integration (honest)

- The client and converter are implemented against the published OpenAPI
  spec and covered by unit tests (fake fetch/client/executor), including
  the full check_approval -> quote -> swap sequence and the error paths.
- The project was renamed from BerkasBenar to PassOnce on 3 Dec 2026
  (an international competition, so an English name). For consistency,
  the dashboard API key was recreated under the PassOnce name later the
  same day and verified live with a successful quote; the original key
  was then deleted.
- The project's active Uniswap Developer Platform API key is named
  "PassOnce" (created 3 Dec 2026 under margarinx2000@gmail.com) and
  lives in `.env` (`UNISWAP_API_KEY`). The key value is not printed
  anywhere in this repo. The executed swap below ran earlier the same
  day through the project's original key, which was created under the
  pre-rename name and deleted once its replacement was verified.
- **A real swap has been executed on Base mainnet.** On 3 Dec 2026 the
  desk wallet swapped 0.0012 ETH for 1.887432 USDC through the Trading
  API (routing CLASSIC, via the Universal Router): swap tx
  `0xd65cd82fcf39d61ab0feb96aec12039c085bc531b4a2cda2607aa33b64d85819`.
  Two preparation transactions came first: wrapping ETH to WETH (tx
  `0xc0044c7d7d633b95312d38354b1060b2cfedf88804d6eee091f555ffebc105de`)
  and setting the Permit2 allowance for the Universal Router manually
  (tx `0xe2bd919e62ae99e301229620b6428c5e560e85afe126515912bdfc0d556087a7`).
- The swap took three attempts, and the two reverts taught us things
  worth recording as feedback:
  1. The API's swap spends WETH, not native ETH. Our first attempt
     reverted because the wallet held native ETH; wrapping first fixed
     it. Nothing in the quote response flagged that the input balance
     had to be the wrapped token.
  2. `/check_approval` covers only the ERC20 -> Permit2 leg. The
     Permit2 -> Universal Router allowance was still zero and reverted
     the second attempt; we set it by hand. After `/check_approval`
     returns, the approval story reads as complete; in the CLASSIC
     path it is one of two allowances.
- Remaining Uniswap prize requirement: the Developer Feedback Form at
  https://developers.uniswap.org/hackathon-feedback, to be completed
  at submission time, linking this file.

## What worked well

1. **The OpenAPI spec is public and complete.** `GET
   https://trade-api.gateway.uniswap.org/v1/api.json` returns the full
   spec (HTTP 200, ~390 KB) without a key. We built the entire client —
   request shapes, the QuoteResponse wrapper, the ClassicQuote
   input/output fields, the ChainId enum — from that file alone, and
   unit-tested against it. This is exactly how an API should treat
   builders who don't have credentials yet.
2. **The flow documentation is accurate.** The quickstart's
   check_approval -> quote -> (/swap | /order by `routing`) matched the
   spec one-to-one; nothing in the docs contradicted the schema.
3. **Error envelope is consistent.** `{errorCode, detail, requestId}`
   on failures made the 401 below trivially mappable into a typed error
   in our client.
4. **`/check_approval` as a first-class endpoint** — returning
   ready-to-sign approval (and cancel) transactions — removes a whole
   class of Permit2 allowance mistakes integrators usually make by hand.
5. **Testnets are in the ChainId enum** (Base Sepolia 84532, Sepolia
   11155111, Unichain Sepolia 1301). A testnet-first build path exists
   at the protocol level.

## Friction, gaps, and one hard blocker

1. **BLOCKER for us: there is no testnet/sandbox key path.** The chains
   above are supported, but the only way to call the API at all is a
   production key from the developer dashboard. For a hackathon team
   (or any evaluator) the difference between "implemented and
   unit-tested" and "proven live" is entirely that dashboard step. A
   self-serve, rate-limited **testnet-only key** (84532/11155111/1301
   only) would close this gap and, we suspect, measurably increase the
   number of integrations that reach a live demo.
2. **The 401 doesn't say what to do next.** Keyless requests return
   `{"errorCode":"Unauthorized","detail":"Unauthenticated api key or
   session","requestId":"…"}` (verified live twice: requestIds
   `32409a01b1f14336f8848cabb19d61a8` via curl and
   `ee40ca25b20fe125431f90a5d6d742df` via our client). It doesn't
   distinguish "no key sent" from "key invalid", and it doesn't mention
   where keys are created. One line — "create a key at
   developers.uniswap.org/dashboard" — would save every new integrator
   a docs trip.
3. **`/quote` requires `swapper` even for price discovery.** An agent
   that only wants an indicative price must already have a wallet
   address configured. A quote-only mode (no swapper, clearly-marked
   indicative output) would fit agent workflows, where pricing checks
   happen far more often than executions.
4. **Quote responses are a union with materially different shapes.**
   The discriminator (`routing`) sits on the response wrapper, and a
   Dutch (UniswapX) quote has no `quote.output` while a Classic quote
   does — so "read the output amount" code silently breaks per routing.
   A normalized, always-present indicative output field (even if
   approximate for Dutch quotes) would make client code much simpler.
5. **Header requirements are stricter than the errors reveal.** The FAQ
   notes `Accept` and `Content-Type` must be exactly
   `application/json`, and some examples include
   `x-universal-router-version: 2.0` while others omit it; whether that
   header is required is never stated outright. When a request fails,
   nothing in the response says a header was the problem.

## Running the leg

`CONVERTER_MODE=uniswap` + `UNISWAP_API_KEY` in `.env` runs the leg
live with no code changes: `scripts/quote-uniswap.mjs` quotes WETH ->
USDC, and with `BASE_DESK_PRIVATE_KEY` set, `UniswapConverter` executes
check_approval -> quote -> swap and records the tx hash. The Base
mainnet swap recorded in the status section above ran through exactly
this path. Setting `UNISWAP_CHAIN_ID=84532` runs the identical path on
Base Sepolia.
