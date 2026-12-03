import { PrivateKey } from '@hiero-ledger/sdk';

/**
 * Parse a private key string from .env.
 *
 * Every key in this project is ECDSA. The Hedera Portal hands out the raw
 * 32-byte key as 0x-prefixed hex, and PrivateKey.fromString() mis-reads
 * that form (it derives the wrong public key, so every transaction fails
 * precheck with INVALID_SIGNATURE — found at the Day-1 live gate, see
 * BUILD-LOG.md). Raw-hex strings therefore go through fromStringECDSA();
 * anything else (e.g. DER hex produced by PrivateKey#toString()) uses the
 * standard fromString().
 */
export function parsePrivateKey(value) {
  const s = String(value).trim();
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(s)) return PrivateKey.fromStringECDSA(s);
  return PrivateKey.fromString(s);
}
