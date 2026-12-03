# Uniswap Integration Feedback

BerkasBenar uses the Uniswap Trading API for one leg of the product: the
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
- The live boundary is proven: our own code path was run against the real
  gateway (`node scripts/quote-uniswap.mjs`).
- **No live quote or swap has been executed, because this project holds
  no Trading API key.** Key creation is a developer-dashboard account
  step; until a key exists in `.env` (`UNISWAP_API_KEY`), every request
  is refused at the auth boundary described below. We did not fake a
  swap, a quote, or a tx hash anywhere in this repo.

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

## What we would do with a key (already wired)

`CONVERTER_MODE=uniswap` + `UNISWAP_API_KEY` in `.env` turns the leg
live with no code changes: `scripts/quote-uniswap.mjs` quotes WETH ->
USDC, and with `BASE_DESK_PRIVATE_KEY` set, `UniswapConverter` executes
check_approval -> quote -> swap and records the tx hash. Setting
`UNISWAP_CHAIN_ID=84532` runs the identical path on Base Sepolia, so
the first live run needs no real funds.
