import { readFileSync, existsSync } from 'node:fs';

/**
 * Minimal .env loader (no dependency): KEY=VALUE lines, # comments.
 * Real secrets live only in .env (mode 600, gitignored). See .env.example
 * and BUILD-LOG.md for the full list the live gate must provide.
 */
export function loadEnv(path = new URL('../.env', import.meta.url).pathname) {
  if (existsSync(path)) {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
    }
  }
  return {
    deskAccountId: process.env.DESK_ACCOUNT_ID || '0.0.700000',
    deskPrivateKey: process.env.DESK_PRIVATE_KEY || '',
    deskName: process.env.DESK_NAME || 'berkasbenar-desk',
    facilitatorUrl: process.env.FACILITATOR_URL || 'https://api.testnet.blocky402.com',
    facilitatorMode: process.env.FACILITATOR_MODE || 'mock',
    hcsTopicId: process.env.HCS_TOPIC_ID || '',
    payoutMode: process.env.PAYOUT_MODE || 'mock',
    port: Number(process.env.PORT || 4021),
  };
}
