/**
 * HCS-14 agent identity — INTERFACE STUB, not yet wired.
 *
 * The design gives every agent (desk + filers) an HCS-14 identity: a UAID
 * (universal agent identifier, "uaid:aid:…") derived from the agent's
 * canonical metadata, resolvable through the HCS-14 registry topics, so
 * verdicts and directory entries can reference a portable on-chain agent
 * identity instead of a bare account id.
 *
 * Status (3 Dec 2026): NOT implemented, and nothing is registered. The
 * reference tooling is the Hashgraph Online standards SDK
 * (@hashgraphonline/standards-sdk), which could not be installed in this
 * build environment: the npm extraction corrupted repeatedly (tar EPERM
 * errors) and the sandbox then blocked exec writes entirely, so the
 * package never landed in a runnable state. Rather than hand-roll a
 * look-alike UAID derivation and risk emitting identifiers that are not
 * actually HCS-14, this module defines the interface the desk will consume
 * and throws NotConfigured until the SDK is installed and verified:
 *
 *   const identity = createHcs14IdentityProvider({ network: 'testnet', sdk });
 *   const uaid = await identity.uaidFor({ name, accountId, ensName });
 *
 * When the SDK lands: build the UAID from the agent metadata with the
 * SDK's HCS-14 helpers, register/resolve through its HCS-14 client, and
 * return the UAID string here. Desk verdicts and the directory then carry
 * `uaid` next to `filerId` / the desk account id.
 */

export class Hcs14NotConfigured extends Error {}

export function createHcs14IdentityProvider({ sdk } = {}) {
  if (!sdk) {
    return {
      async uaidFor(agent) {
        throw new Hcs14NotConfigured(
          `HCS-14 identity for ${agent?.name ?? 'agent'} is not available: ` +
            'the standards SDK is not installed in this environment (see src/hcs14.mjs). ' +
            'No identity has been registered or derived.',
        );
      },
    };
  }
  // INTEGRATION POINT: delegate to the standards SDK's HCS-14 UAID builder
  // and registry client here; keep the uaidFor({name, accountId, ensName})
  // shape so desk.mjs does not change when this lands.
  throw new Hcs14NotConfigured('HCS-14 SDK wiring not implemented yet (see src/hcs14.mjs)');
}
