import { Transaction } from '@hiero-ledger/sdk';

/**
 * Facilitator interface (x402 v2).
 *
 * The desk never talks to Hedera directly for fee settlement: the filer
 * partially signs a TransferTransaction whose transaction id is generated
 * under the facilitator's fee-payer account, and the facilitator co-signs as
 * fee payer and submits it. The desk only calls verify() then settle().
 *
 * Implementations:
 *  - MockFacilitator: local, no network. Verifies the payload the same way
 *    the real facilitator does (decode the transaction, match amount/payTo,
 *    cryptographically verify the payer's signature against the payer's
 *    registered public key) and records settlements in memory.
 *  - HttpFacilitator: the live Blocky402 facilitator over HTTP.
 *
 * Both expose: supported(), feePayer(), verify(payload, requirements),
 * settle(payload, requirements).
 */

export const NETWORK = 'hedera:testnet';
export const HBAR_ASSET = '0.0.0';

/** Build the v2 payment requirements the desk quotes for one paid call. */
export function buildRequirements({ payTo, amountTinybar, feePayer, resource = '/applications', description }) {
  return {
    scheme: 'exact',
    network: NETWORK,
    amount: String(amountTinybar),
    asset: HBAR_ASSET,
    payTo,
    maxTimeoutSeconds: 300,
    extra: { feePayer, assetTransferMethod: 'cryptoTransfer' },
    ...(description ? { description } : {}),
    ...(resource ? { resource } : {}),
  };
}

export class MockFacilitator {
  /**
   * @param {{ feePayer: string, keys: Map<string, import('@hiero-ledger/sdk').PublicKey> }} opts
   *        keys maps payer account id -> its public key (stands in for the
   *        on-chain key lookup the real facilitator performs).
   */
  constructor({ feePayer, keys }) {
    this._feePayer = feePayer;
    this._keys = keys;
    this.settlements = [];
  }

  async supported() {
    return {
      x402Version: 2,
      kinds: [{ x402Version: 2, scheme: 'exact', network: NETWORK, extra: { feePayer: this._feePayer } }],
      signers: { 'hedera:*': [this._feePayer] },
    };
  }

  async feePayer() {
    return this._feePayer;
  }

  async verify(paymentPayload, paymentRequirements) {
    const fail = (invalidReason, payer) => ({ isValid: false, invalidReason, payer });
    const txB64 = paymentPayload?.payload?.transaction;
    if (!txB64) return fail('payload_missing_transaction');
    let tx;
    try {
      tx = Transaction.fromBytes(Buffer.from(txB64, 'base64'));
    } catch {
      return fail('payload_not_a_transaction');
    }
    if (tx.transactionId?.accountId?.toString() !== this._feePayer) {
      return fail('transaction_id_not_under_fee_payer');
    }
    // hbarTransfers is an ObjectMap<AccountId, Hbar> (no .forEach in SDK 2.90).
    const transfers = new Map();
    const hbarTransfers = tx.hbarTransfers;
    if (hbarTransfers?.keys) {
      for (const accountId of hbarTransfers.keys()) {
        const hbar = hbarTransfers.get(accountId);
        transfers.set(accountId.toString(), hbar.toTinybars().toNumber());
      }
    }
    const amount = Number(paymentRequirements.amount);
    if (transfers.get(paymentRequirements.payTo) !== amount) {
      return fail('payto_amount_mismatch');
    }
    let payer;
    for (const [account, amt] of transfers) {
      if (amt === -amount) payer = account;
    }
    if (!payer) return fail('payer_transfer_not_found');
    const key = this._keys.get(payer);
    if (!key) return fail('payer_key_unknown', payer);
    let signed = false;
    try {
      signed = await key.verifyTransaction(tx);
    } catch {
      signed = false;
    }
    if (!signed) return fail('signature_invalid', payer);
    return { isValid: true, payer };
  }

  async settle(paymentPayload, paymentRequirements) {
    const v = await this.verify(paymentPayload, paymentRequirements);
    if (!v.isValid) {
      return { success: false, errorReason: v.invalidReason, payer: v.payer, network: NETWORK };
    }
    const transaction = `mock-settle-${this.settlements.length + 1}`;
    this.settlements.push({ transaction, payer: v.payer, amount: paymentRequirements.amount, payTo: paymentRequirements.payTo });
    return { success: true, transaction, network: NETWORK, payer: v.payer };
  }
}

export class HttpFacilitator {
  /** @param {{ baseUrl: string }} opts e.g. https://api.testnet.blocky402.com */
  constructor({ baseUrl }) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this._supported = null;
  }

  async supported() {
    if (!this._supported) {
      const res = await fetch(`${this.baseUrl}/supported`);
      if (!res.ok) throw new Error(`facilitator /supported -> ${res.status}`);
      this._supported = await res.json();
    }
    return this._supported;
  }

  /** The fee payer is read live from /supported at boot; it can rotate. */
  async feePayer() {
    const s = await this.supported();
    const fromSigners = s.signers?.['hedera:*']?.[0];
    if (fromSigners) return fromSigners;
    const kind = (s.kinds ?? []).find((k) => k.network === NETWORK);
    return kind?.extra?.feePayer;
  }

  async _post(path, paymentPayload, paymentRequirements) {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements }),
    });
    if (!res.ok) throw new Error(`facilitator ${path} -> ${res.status}`);
    return res.json();
  }

  async verify(paymentPayload, paymentRequirements) {
    return this._post('/verify', paymentPayload, paymentRequirements);
  }

  async settle(paymentPayload, paymentRequirements) {
    return this._post('/settle', paymentPayload, paymentRequirements);
  }
}
