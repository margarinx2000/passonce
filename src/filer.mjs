import { PrivateKey } from '@hiero-ledger/sdk';
import { parsePrivateKey } from './keys.mjs';
import { createClientHederaSigner } from '@x402/hedera';
import { ExactHederaScheme } from '@x402/hedera/exact/client';

/**
 * A filer agent: an independent agent that pays the desk's x402 fee to
 * submit applications and collects first-pass bounties.
 *
 * The filer holds its own Hedera key. It never talks to the facilitator
 * directly: it answers the desk's 402 with a PAYMENT-SIGNATURE header
 * carrying a partially signed TransferTransaction (transaction id generated
 * under the facilitator's fee-payer account), exactly as the Hedera exact
 * scheme defines. The facilitator co-signs as fee payer at settlement, so
 * the filer needs the fee amount in HBAR but no extra gas money.
 */
export class FilerAgent {
  /**
   * @param {{ name: string, accountId: string, privateKey: PrivateKey|string }} opts
   */
  constructor({ name, accountId, privateKey }) {
    this.name = name;
    this.accountId = accountId;
    this.privateKey = typeof privateKey === 'string' ? parsePrivateKey(privateKey) : privateKey;
    const signer = createClientHederaSigner(accountId, this.privateKey, { network: 'hedera:testnet' });
    this.scheme = new ExactHederaScheme(signer);
  }

  /**
   * Submit one application to a desk base URL. Handles the full x402 dance:
   * unpaid POST -> 402 + PAYMENT-REQUIRED -> sign -> paid POST -> verdict.
   * @returns {Promise<{ status: number, verdict: object|null, paymentResponse: object|null }>}
   */
  async submitApplication(deskUrl, application) {
    const url = `${deskUrl.replace(/\/$/, '')}/applications`;
    const headers = { 'content-type': 'application/json', 'x-filer-id': this.accountId };
    const body = JSON.stringify(application);

    const first = await fetch(url, { method: 'POST', headers, body });
    if (first.status !== 402) {
      return { status: first.status, verdict: await first.json().catch(() => null), paymentResponse: null };
    }
    const requiredHeader = first.headers.get('payment-required');
    const required = requiredHeader
      ? JSON.parse(Buffer.from(requiredHeader, 'base64').toString('utf8'))
      : await first.json();
    const requirements = required.accepts?.[0];
    if (!requirements) throw new Error('402 response carried no payment requirements');

    const result = await this.scheme.createPaymentPayload(2, requirements);
    const envelope = { ...result, accepted: requirements };
    const paid = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'payment-signature': Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64') },
      body,
    });
    const paymentResponseHeader = paid.headers.get('payment-response');
    return {
      status: paid.status,
      verdict: await paid.json().catch(() => null),
      paymentResponse: paymentResponseHeader
        ? JSON.parse(Buffer.from(paymentResponseHeader, 'base64').toString('utf8'))
        : null,
    };
  }
}
