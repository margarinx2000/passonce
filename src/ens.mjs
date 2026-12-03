import { createPublicClient, createWalletClient, http, encodeFunctionData } from 'viem';
import { sepolia } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { namehash, labelhash } from 'viem/ens';

/**
 * Minimal ENS client for the Sepolia LEGACY (ENSv1) deployment — the
 * fallback the design doc names explicitly: standard ENS text records on
 * Sepolia satisfy "the record lives on the ENS name" while ENSv2's Sepolia
 * registrar flow settles. Addresses are the official ones from
 * docs.ens.domains/learn/deployments (Sepolia, legacy):
 *
 *   Registry               0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e
 *   ETH Registrar Controller 0xfb3cE5D01e0f33f41DbB39035dB9745962F1f968
 *   Public Resolver        0xE99638b40E4Fff0129D56f03b55b6bbC4BBE49b5
 *
 * Reads are plain registry -> resolver -> text() calls. Writes are signed
 * by the ENS owner wallet (the throwaway key in .env, ENS_OWNER_PRIVATE_KEY)
 * which owns the desk's parent name and therefore every filer subname.
 * Record writes batch through the resolver's multicall so a filer's two
 * counters move in ONE transaction and can never end up half-updated.
 */

export const SEPOLIA_ENS = {
  registry: '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e',
  controller: '0xfb3cE5D01e0f33f41DbB39035dB9745962F1f968',
  publicResolver: '0xE99638b40E4Fff0129D56f03b55b6bbC4BBE49b5',
};

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

export const registryAbi = [
  { type: 'function', name: 'owner', stateMutability: 'view', inputs: [{ name: 'node', type: 'bytes32' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'resolver', stateMutability: 'view', inputs: [{ name: 'node', type: 'bytes32' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'setResolver', stateMutability: 'nonpayable', inputs: [{ name: 'node', type: 'bytes32' }, { name: 'resolver', type: 'address' }], outputs: [] },
  {
    type: 'function', name: 'setSubnodeRecord', stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' }, { name: 'label', type: 'bytes32' },
      { name: 'owner', type: 'address' }, { name: 'resolver', type: 'address' },
      { name: 'ttl', type: 'uint64' },
    ],
    outputs: [],
  },
];

export const resolverAbi = [
  { type: 'function', name: 'text', stateMutability: 'view', inputs: [{ name: 'node', type: 'bytes32' }, { name: 'key', type: 'string' }], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'setText', stateMutability: 'nonpayable', inputs: [{ name: 'node', type: 'bytes32' }, { name: 'key', type: 'string' }, { name: 'value', type: 'string' }], outputs: [] },
  { type: 'function', name: 'multicall', stateMutability: 'nonpayable', inputs: [{ name: 'data', type: 'bytes[]' }], outputs: [{ type: 'bytes[]' }] },
];

// NOTE: the controller actually deployed on Sepolia (verified on Sourcify)
// uses a newer Registration struct than the mainnet-era controller:
// `reverseRecord` is a uint8 and the last field is `referrer` (bytes32),
// NOT `ownerControlledFuses` (uint16). Encoding the old struct produces a
// different function selector and every call reverts with empty data.
const registrationComponents = [
  { name: 'label', type: 'string' },
  { name: 'owner', type: 'address' },
  { name: 'duration', type: 'uint256' },
  { name: 'secret', type: 'bytes32' },
  { name: 'resolver', type: 'address' },
  { name: 'data', type: 'bytes[]' },
  { name: 'reverseRecord', type: 'uint8' },
  { name: 'referrer', type: 'bytes32' },
];

export const controllerAbi = [
  { type: 'function', name: 'available', stateMutability: 'view', inputs: [{ name: 'name', type: 'string' }], outputs: [{ type: 'bool' }] },
  {
    type: 'function', name: 'rentPrice', stateMutability: 'view',
    inputs: [{ name: 'name', type: 'string' }, { name: 'duration', type: 'uint256' }],
    outputs: [{ type: 'tuple', components: [{ name: 'base', type: 'uint256' }, { name: 'premium', type: 'uint256' }] }],
  },
  { type: 'function', name: 'minCommitmentAge', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  {
    type: 'function', name: 'makeCommitment', stateMutability: 'view',
    inputs: [{ name: 'registration', type: 'tuple', components: registrationComponents }],
    outputs: [{ type: 'bytes32' }],
  },
  { type: 'function', name: 'commit', stateMutability: 'nonpayable', inputs: [{ name: 'commitment', type: 'bytes32' }], outputs: [] },
  {
    type: 'function', name: 'register', stateMutability: 'payable',
    inputs: [{ name: 'registration', type: 'tuple', components: registrationComponents }],
    outputs: [{ type: 'uint256' }],
  },
];

/**
 * Create an ENS client. `privateKey` is optional: without it the client is
 * read-only and every write throws.
 */
export function createEnsClient({ rpcUrl, privateKey, contracts = SEPOLIA_ENS }) {
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
  const account = privateKey ? privateKeyToAccount(privateKey) : null;
  const walletClient = account
    ? createWalletClient({ account, chain: sepolia, transport: http(rpcUrl) })
    : null;

  const requireWallet = () => {
    if (!walletClient) throw new Error('ENS client is read-only (no ENS_OWNER_PRIVATE_KEY configured)');
    return walletClient;
  };

  const writeAndWait = async (request) => {
    const wallet = requireWallet();
    const hash = await wallet.writeContract(request);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`ENS transaction reverted: ${hash}`);
    return hash;
  };

  async function resolverFor(name) {
    const resolver = await publicClient.readContract({
      address: contracts.registry, abi: registryAbi, functionName: 'resolver', args: [namehash(name)],
    });
    return resolver === ZERO_ADDRESS ? null : resolver;
  }

  return {
    account,
    publicClient,
    contracts,

    async balance() {
      if (!account) throw new Error('ENS client has no account configured');
      return publicClient.getBalance({ address: account.address });
    },

    async ownerOf(name) {
      const owner = await publicClient.readContract({
        address: contracts.registry, abi: registryAbi, functionName: 'owner', args: [namehash(name)],
      });
      return owner === ZERO_ADDRESS ? null : owner;
    },

    resolverFor,

    /** Point a name the wallet owns at a resolver (defaults to the public resolver). */
    async setResolver(name, resolver = contracts.publicResolver) {
      return writeAndWait({
        address: contracts.registry, abi: registryAbi, functionName: 'setResolver',
        args: [namehash(name), resolver],
      });
    },

    /** Read one text record. Returns null when the name has no resolver or the record is unset/empty. */
    async readText(name, key) {
      const resolver = await resolverFor(name);
      if (!resolver) return null;
      const value = await publicClient.readContract({
        address: resolver, abi: resolverAbi, functionName: 'text', args: [namehash(name), key],
      });
      return value === '' ? null : value;
    },

    /** Write one text record. Returns the transaction hash. */
    async setText(name, key, value) {
      const resolver = (await resolverFor(name)) ?? contracts.publicResolver;
      return writeAndWait({
        address: resolver, abi: resolverAbi, functionName: 'setText',
        args: [namehash(name), key, value],
      });
    },

    /**
     * Write several text records on one name in a single transaction via the
     * resolver's multicall. Returns the transaction hash.
     */
    async setTexts(name, entries) {
      const resolver = (await resolverFor(name)) ?? contracts.publicResolver;
      const node = namehash(name);
      const data = entries.map(([key, value]) =>
        encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [node, key, value] }),
      );
      return writeAndWait({
        address: resolver, abi: resolverAbi, functionName: 'multicall', args: [data],
      });
    },

    /** Create (or overwrite) a subname under a parent the wallet owns, pointing at the public resolver. */
    async createSubname(parentName, label) {
      const wallet = requireWallet();
      return writeAndWait({
        address: contracts.registry, abi: registryAbi, functionName: 'setSubnodeRecord',
        args: [namehash(parentName), labelhash(label), wallet.account.address, contracts.publicResolver, 0n],
      });
    },

    async available(label) {
      return publicClient.readContract({
        address: contracts.controller, abi: controllerAbi, functionName: 'available', args: [label],
      });
    },

    async rentPriceWei(label, durationSec) {
      const price = await publicClient.readContract({
        address: contracts.controller, abi: controllerAbi, functionName: 'rentPrice',
        args: [label, BigInt(durationSec)],
      });
      return price.base + price.premium;
    },

    /**
     * Full commit -> wait -> register flow for a second-level .eth name.
     * Returns { commitment, commitTx, registerTx, priceWei }.
     */
    async registerEthName(label, { durationSec = 31_536_000, secret } = {}) {
      const wallet = requireWallet();
      const registration = {
        label,
        owner: account.address,
        duration: BigInt(durationSec),
        secret,
        resolver: contracts.publicResolver,
        data: [],
        reverseRecord: 0,
        referrer: '0x0000000000000000000000000000000000000000000000000000000000000000',
      };
      // Simulate the commitment first: a wrong struct shape fails here, for
      // free, before any transaction is sent.
      const commitment = await publicClient.readContract({
        address: contracts.controller, abi: controllerAbi, functionName: 'makeCommitment', args: [registration],
      });
      const commitTx = await writeAndWait({
        address: contracts.controller, abi: controllerAbi, functionName: 'commit', args: [commitment],
      });
      const minAge = await publicClient.readContract({
        address: contracts.controller, abi: controllerAbi, functionName: 'minCommitmentAge',
      });
      // Do NOT sleep a fixed wall-clock duration here: the controller
      // measures commitment age by block timestamp, and a public RPC's
      // chain head can lag wall-clock by tens of seconds (a fixed 65s and
      // then 90s sleep both lost that race on Sepolia: register reverted
      // CommitmentTooNew). Instead poll THIS RPC's head block until its
      // timestamp proves the commitment is ripe, so the register call —
      // simulated against the same head — cannot come back too new.
      const commitReceipt = await publicClient.getTransactionReceipt({ hash: commitTx });
      const commitBlock = await publicClient.getBlock({ blockNumber: commitReceipt.blockNumber });
      const ripeAt = commitBlock.timestamp + minAge + 10n;
      const deadline = Date.now() + 15 * 60 * 1000;
      for (;;) {
        const head = await publicClient.getBlock();
        if (head.timestamp >= ripeAt) break;
        if (Date.now() > deadline) {
          throw new Error(`commitment ${commitment} still not ripe after 15 minutes of polling`);
        }
        await new Promise((resolve) => setTimeout(resolve, 6000));
      }
      const priceWei = await this.rentPriceWei(label, durationSec);
      const registerTx = await writeAndWait({
        address: contracts.controller, abi: controllerAbi, functionName: 'register',
        args: [registration], value: priceWei,
      });
      return { commitment, commitTx, registerTx, priceWei };
    },
  };
}
