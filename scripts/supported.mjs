// Read-only probe: print what the live Blocky402 testnet facilitator
// advertises (fee payer, networks, methods). Used by the Day-1 gate.
// Usage: node scripts/supported.mjs [facilitatorUrl]
import { HttpFacilitator, NETWORK } from '../src/facilitator.mjs';

const url = process.argv[2] ?? 'https://api.testnet.blocky402.com';
const facilitator = new HttpFacilitator({ baseUrl: url });
const supported = await facilitator.supported();
const kind = (supported.kinds ?? []).find((k) => k.network === NETWORK);
console.log('facilitator:', url);
console.log('network:', NETWORK, kind ? 'present' : 'MISSING');
console.log('feePayer:', await facilitator.feePayer());
console.log('signers:', JSON.stringify(supported.signers ?? {}));
