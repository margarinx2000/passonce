import { createEnsClient } from './ens.mjs';
import { createEnsV2Client } from './ens-v2.mjs';

/**
 * Pick the ENS client for the configured mode (ENS_MODE env, surfaced as
 * env.ensMode):
 *
 *   'v1' -> src/ens.mjs, the Sepolia LEGACY deployment. Implemented in
 *           full, but its registrar controller was never authorized on
 *           the legacy base registrar, so registrations cannot succeed
 *           there (BUILD-LOG.md Day-2 "Live run"). Kept intact as the
 *           documented fallback and for read-only use.
 *   'v2' -> src/ens-v2.mjs, the Sepolia ENSv2 deployment (hierarchical
 *           registries, ERC20-paid registrar, PermissionedResolver
 *           records). This is the deployment the ENS prize track targets
 *           and the one the live proof runs on.
 *
 * Both clients expose the same method surface, so EnsTierStore and the
 * setup/demo scripts are mode-agnostic.
 */
export function createEnsClientForMode({ mode = 'v1', ...opts }) {
  return mode === 'v2' ? createEnsV2Client(opts) : createEnsClient(opts);
}
