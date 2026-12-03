# Uniswap Integration Feedback

BerkasBenar uses the Uniswap Trading API for one leg of the product: the
desk converts a tranche of its accumulated x402 fee income into the bounty
pool's payout token, topping the pool up on a schedule.

_This file is written as the integration lands (Day 3). It will record: what
worked, bugs found, documentation gaps, and DX friction, with the swap
transaction references from the demo._

## Status

- Day 1 (3 Dec): converter interface + mock in place (`src/swap.mjs`);
  Trading API wiring is a Day-3 step.
