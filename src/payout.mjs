import {
  Client,
  TransferTransaction,
  Hbar,
} from '@hiero-ledger/sdk';
import { parsePrivateKey } from './keys.mjs';

/**
 * Bounty payout interface.
 *
 * When an application passes the checklist on its first submission, the desk
 * pays the bounty from its own account to the filer's account. Payouts are
 * the desk's money movement, separate from fee settlement (the facilitator
 * handles fees; the desk pays bounties directly).
 *
 * Implementations:
 *  - MockPayout: records payouts in memory with mock transaction ids.
 *  - HederaPayout: a real HBAR TransferTransaction on Hedera testnet from
 *    the desk account. Code-complete; goes live when the Day-1 gate provides
 *    DESK_ACCOUNT_ID + DESK_PRIVATE_KEY (see BUILD-LOG.md). Paying in HTS
 *    USDC (0.0.429274) instead of HBAR is a later switch: it additionally
 *    needs token association on both accounts.
 *
 * Both expose: pay({ toAccountId, amountTinybar, memo }) -> { txId }
 */

export class MockPayout {
  constructor() {
    this.payouts = [];
  }

  async pay({ toAccountId, amountTinybar, memo }) {
    const txId = `mock-payout-${this.payouts.length + 1}`;
    this.payouts.push({ txId, toAccountId, amountTinybar, memo });
    return { txId };
  }
}

export class HederaPayout {
  /**
   * @param {{ accountId: string, privateKey: string }} opts the desk account
   */
  constructor({ accountId, privateKey }) {
    if (!accountId || !privateKey) {
      throw new Error('HederaPayout requires DESK_ACCOUNT_ID and DESK_PRIVATE_KEY');
    }
    this.accountId = accountId;
    this.client = Client.forTestnet().setOperator(accountId, parsePrivateKey(privateKey));
  }

  async pay({ toAccountId, amountTinybar, memo }) {
    const tx = await new TransferTransaction()
      .addHbarTransfer(this.accountId, Hbar.fromTinybars(-amountTinybar))
      .addHbarTransfer(toAccountId, Hbar.fromTinybars(amountTinybar))
      .setTransactionMemo(memo ?? 'BerkasBenar first-pass bounty')
      .execute(this.client);
    const receipt = await tx.getReceipt(this.client);
    if (receipt.status.toString() !== 'SUCCESS') {
      throw new Error(`bounty payout failed with status ${receipt.status.toString()}`);
    }
    return { txId: tx.transactionId.toString() };
  }
}

/** Pick the payout implementation from config. */
export function createPayout({ mode, accountId, privateKey }) {
  if (mode === 'hedera') return new HederaPayout({ accountId, privateKey });
  return new MockPayout();
}
