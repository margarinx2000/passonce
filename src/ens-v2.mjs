import {
  createPublicClient,
  createWalletClient,
  http,
  encodeFunctionData,
  decodeFunctionResult,
  parseAbi,
  parseEventLogs,
  keccak256,
  toBytes,
  bytesToHex,
  getAddress,
} from 'viem';
import { sepolia } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { namehash, labelhash, packetToBytes } from 'viem/ens';

/**
 * ENS client for the Sepolia ENSv2 deployment — the prize-aligned target
 * (the ETHGlobal ENS track is literally "Best Use of ENSv2"), implemented
 * after the Sepolia LEGACY deployment proved unregistrable (see
 * BUILD-LOG.md Day-2 "Live run": the documented legacy controller was
 * never authorized on the base registrar).
 *
 * Official addresses from docs.ens.domains/learn/deployments (Sepolia,
 * ENSv2; deployment sources ensdomains/contracts-v2 @ 07e55a05):
 *
 *   Root Registry            0xb458d6a3a77919449d03e7a6903c26827c1eC43f
 *   ETH Registry             0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4
 *   ETH Registrar            0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3
 *   StandardRentPriceOracle  0x8196665d4ca7488b6474a9ec8e7d2719fb42263a
 *   UserRegistryImpl         0x9bd8a88719068d09ecee662f36c0e3856708366a
 *   PermissionedResolverImpl 0x115eb53f0c60696633855f90b138178fb40b2b2c
 *   VerifiableFactory        0xda70306c98e97ece36f997a21368e53298572991
 *   MockUSDC (payment token) 0x240b0316df57887dbbe58b586508b19e633a14aa
 *
 * How ENSv2 differs from the legacy client in src/ens.mjs:
 *
 * - Names live in a HIERARCHY of registries. `passonce.eth` is an
 *   ERC1155 entry in the ETH Registry; its subnames live in a dedicated
 *   UserRegistry (a VerifiableFactory proxy of UserRegistryImpl) that is
 *   stored as the name's subregistry. Registry reads/writes are per-label
 *   within the owning registry (`getResolver(label)`, `register(label,
 *   ...)`), and EnhancedAccessControl roles granted on ROOT_RESOURCE (0)
 *   apply to every resource in that registry.
 * - Registration is commit -> wait -> register on the ETH Registrar, but
 *   payment is an ERC20 (MockUSDC on Sepolia; ETH is NOT accepted), pulled
 *   via transferFrom to the registrar's beneficiary. MockUSDC mint() is
 *   permissionless, so the client tops itself up from the faucet built
 *   into the token.
 * - Records live in a PermissionedResolver proxy (deployed per desk via
 *   the VerifiableFactory, initialized with the owner wallet holding the
 *   setter roles on ROOT_RESOURCE). Writes are `setText(dnsEncodedName,
 *   key, value)` (batched through the resolver's multicall); reads are
 *   the ENSIP-10 form `resolve(dnsEncodedName, text(node, key))`. One
 *   resolver proxy serves every name the desk owns, keyed by namehash.
 * - The commitment binds the subregistry and resolver addresses, so the
 *   two proxies are deployed BEFORE committing (their addresses are
 *   deterministic: VerifiableFactory CREATE2-style proxies keyed by
 *   deployer + salt, so they can be predicted and re-used across runs).
 *
 * The method surface intentionally mirrors src/ens.mjs (createEnsClient)
 * so EnsTierStore, the setup scripts and the demo spine work unchanged:
 * readText / setText / setTexts / ownerOf / resolverFor / setResolver /
 * createSubname / available / rentPriceWei / registerEthName / balance.
 */

export const SEPOLIA_ENS_V2 = {
  rootRegistry: '0xb458d6a3a77919449d03e7a6903c26827c1eC43f',
  ethRegistry: '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4',
  ethRegistrar: '0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3',
  rentPriceOracle: '0x8196665d4ca7488b6474a9ec8e7d2719fb42263a',
  userRegistryImpl: '0x9bd8a88719068d09ecee662f36c0e3856708366a',
  permissionedResolverImpl: '0x115eb53f0c60696633855f90b138178fb40b2b2c',
  verifiableFactory: '0xda70306c98e97ece36f997a21368e53298572991',
  paymentToken: '0x240b0316df57887dbbe58b586508b19e633a14aa', // MockUSDC
  paymentTokenDecimals: 6,
};

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const ZERO_BYTES32 = '0x0000000000000000000000000000000000000000000000000000000000000000';

// Registry roles (RegistryRolesLib in contracts-v2). An admin role is its
// base role shifted 128 bits. Roles granted on ROOT_RESOURCE apply to
// every resource in the registry (EnhancedAccessControl fallback).
const role = (bit) => 1n << BigInt(bit);
const adminOf = (r) => r << 128n;
export const REGISTRY_ROLES = {
  REGISTRAR: role(0),
  SET_PARENT: role(8),
  UNREGISTER: role(12),
  RENEW: role(16),
  SET_SUBREGISTRY: role(20),
  SET_RESOLVER: role(24),
  CAN_TRANSFER_ADMIN: role(28) << 128n,
  UPGRADE: role(124),
};

/** Bitmap the ETH Registrar grants a .eth owner at registration; mirrored for filer subnames. */
export const REGISTRATION_ROLE_BITMAP =
  REGISTRY_ROLES.SET_SUBREGISTRY |
  adminOf(REGISTRY_ROLES.SET_SUBREGISTRY) |
  REGISTRY_ROLES.SET_RESOLVER |
  adminOf(REGISTRY_ROLES.SET_RESOLVER) |
  REGISTRY_ROLES.CAN_TRANSFER_ADMIN;

/** Root bitmap granted to the desk wallet on its own UserRegistry at initialize(). */
export const USER_REGISTRY_ROOT_BITMAP =
  REGISTRY_ROLES.REGISTRAR |
  adminOf(REGISTRY_ROLES.REGISTRAR) |
  REGISTRY_ROLES.SET_PARENT |
  adminOf(REGISTRY_ROLES.SET_PARENT) |
  REGISTRY_ROLES.RENEW |
  adminOf(REGISTRY_ROLES.RENEW) |
  REGISTRY_ROLES.UNREGISTER |
  adminOf(REGISTRY_ROLES.UNREGISTER) |
  REGISTRY_ROLES.UPGRADE |
  adminOf(REGISTRY_ROLES.UPGRADE);

// Resolver roles (PermissionedResolverLib in contracts-v2).
export const RESOLVER_ROLES = {
  SET_ADDRESS: role(0),
  SET_TEXT: role(4),
  SET_CONTENTHASH: role(8),
  SET_ABI: role(12),
  SET_INTERFACE: role(16),
  SET_NAME: role(20),
  SET_DATA: role(24),
  LINK: role(28),
  UPGRADE: role(124),
};

/** Root bitmap granted to the desk wallet on its PermissionedResolver at initialize(). */
export const RESOLVER_ROOT_BITMAP = Object.values(RESOLVER_ROLES).reduce(
  (acc, r) => acc | r | adminOf(r),
  0n,
);

export const registrarAbi = parseAbi([
  'function isAvailable(string label) view returns (bool)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256 tokenId)',
  'function MIN_COMMITMENT_AGE() view returns (uint64)',
]);

// PermissionedRegistry surface (ETH Registry, UserRegistry and the root
// registry all share it). getState returns the State struct as a tuple.
export const registryAbi = [
  {
    type: 'function', name: 'getState', stateMutability: 'view',
    inputs: [{ name: 'anyId', type: 'uint256' }],
    outputs: [{
      name: 'state', type: 'tuple',
      components: [
        { name: 'status', type: 'uint8' },
        { name: 'expiry', type: 'uint64' },
        { name: 'latestOwner', type: 'address' },
        { name: 'tokenId', type: 'uint256' },
        { name: 'resource', type: 'uint256' },
      ],
    }],
  },
  { type: 'function', name: 'getResolver', stateMutability: 'view', inputs: [{ name: 'label', type: 'string' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'getSubregistry', stateMutability: 'view', inputs: [{ name: 'label', type: 'string' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'getParent', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }, { type: 'string' }] },
  {
    type: 'function', name: 'register', stateMutability: 'nonpayable',
    inputs: [
      { name: 'label', type: 'string' }, { name: 'owner', type: 'address' },
      { name: 'registry', type: 'address' }, { name: 'resolver', type: 'address' },
      { name: 'roleBitmap', type: 'uint256' }, { name: 'expiry', type: 'uint64' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function', name: 'setResolver', stateMutability: 'nonpayable',
    inputs: [{ name: 'anyId', type: 'uint256' }, { name: 'resolver', type: 'address' }],
    outputs: [],
  },
  {
    type: 'function', name: 'setParent', stateMutability: 'nonpayable',
    inputs: [{ name: 'parent', type: 'address' }, { name: 'label', type: 'string' }],
    outputs: [],
  },
];

const grantComponents = [
  { name: 'account', type: 'address' },
  { name: 'roleBitmap', type: 'uint256' },
];

export const factoryAbi = [
  {
    type: 'function', name: 'deployProxy', stateMutability: 'nonpayable',
    inputs: [
      { name: 'implementation', type: 'address' },
      { name: 'salt', type: 'uint256' },
      { name: 'data', type: 'bytes' },
    ],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function', name: 'predictProxyAddress', stateMutability: 'view',
    inputs: [
      { name: 'deployer', type: 'address' },
      { name: 'salt', type: 'uint256' },
    ],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'event', name: 'ProxyDeployed',
    inputs: [
      { name: 'sender', type: 'address', indexed: true },
      { name: 'proxyAddress', type: 'address', indexed: true },
      { name: 'salt', type: 'uint256', indexed: false },
      { name: 'implementation', type: 'address', indexed: false },
    ],
  },
];

export const userRegistryInitAbi = [
  {
    type: 'function', name: 'initialize', stateMutability: 'nonpayable',
    inputs: [{ name: 'grants', type: 'tuple[]', components: grantComponents }],
    outputs: [],
  },
];

export const resolverInitAbi = [
  {
    type: 'function', name: 'initialize', stateMutability: 'nonpayable',
    inputs: [
      { name: 'grants', type: 'tuple[]', components: grantComponents },
      { name: 'calls', type: 'bytes[]' },
    ],
    outputs: [],
  },
];

export const resolverAbi = parseAbi([
  'function setText(bytes name, string key, string value)',
  'function multicall(bytes[] calls) returns (bytes[] results)',
  'function resolve(bytes name, bytes data) view returns (bytes)',
  'function getRecordId(bytes32 node) view returns (uint256)',
]);

const textProfileAbi = parseAbi(['function text(bytes32 node, string key) view returns (string)']);

const erc20Abi = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function mint(address to, uint256 amount)',
  'function decimals() view returns (uint8)',
]);

/**
 * Deterministic VerifiableFactory salt for a desk-owned proxy.
 * FROZEN CONSTANT, not a display name: the `berkasbenar:` seed derives the
 * CREATE2 addresses of the desk's already-deployed UserRegistry and
 * PermissionedResolver proxies, which hold every live ENS record. The
 * project was renamed to PassOnce on 3 Dec 2026, but changing this seed
 * would point the client at undeployed proxies and orphan the records;
 * the seed string stays exactly as deployed.
 */
export const proxySalt = (purpose) => BigInt(keccak256(toBytes(`berkasbenar:${purpose}:v1`)));

/**
 * DNS wire encoding of a name as a hex string. viem's packetToBytes
 * returns a Uint8Array, but this viem version's ABI encoder mangles a
 * raw Uint8Array passed to a `bytes` parameter (it stringifies the
 * array into comma-joined decimals inside the calldata, which the RPC
 * then rejects as invalid hex — this failed the first desk-rules write
 * in the live setup run). Always convert to hex before encoding.
 */
export const dnsEncodedName = (name) => bytesToHex(packetToBytes(name));

/**
 * Split the names this client serves: `<label>.eth` (an entry in the ETH
 * Registry) and `<sub>.<label>.eth` (an entry in that name's UserRegistry).
 * Anything deeper throws: the desk's directory only ever uses these two
 * shapes, and silently guessing a registry would be worse than failing.
 */
export function parseEnsV2Name(name) {
  const labels = String(name).split('.');
  if (labels.length === 2 && labels[1] === 'eth' && labels[0]) {
    return { kind: 'eth-name', label: labels[0] };
  }
  if (labels.length === 3 && labels[2] === 'eth' && labels[0] && labels[1]) {
    return { kind: 'subname', label: labels[0], parentLabel: labels[1] };
  }
  throw new Error(
    `ENSv2 client only handles <label>.eth and <sub>.<label>.eth names, got ${JSON.stringify(name)}`,
  );
}

/**
 * Create an ENSv2 client. `privateKey` is optional: without it the client
 * is read-only and every write throws.
 */
export function createEnsV2Client({ rpcUrl, privateKey, contracts = SEPOLIA_ENS_V2 }) {
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
  const account = privateKey ? privateKeyToAccount(privateKey) : null;
  const walletClient = account
    ? createWalletClient({ account, chain: sepolia, transport: http(rpcUrl) })
    : null;

  const requireWallet = () => {
    if (!walletClient) throw new Error('ENSv2 client is read-only (no ENS_OWNER_PRIVATE_KEY configured)');
    return walletClient;
  };

  const writeAndWait = async (request) => {
    const wallet = requireWallet();
    const hash = await wallet.writeContract(request);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`ENSv2 transaction reverted: ${hash}`);
    return hash;
  };

  const readRegistry = (address, functionName, args) =>
    publicClient.readContract({ address, abi: registryAbi, functionName, args });

  /** The registry contract that owns `name`, plus the label within it. */
  async function registryContextFor(name) {
    const parsed = parseEnsV2Name(name);
    if (parsed.kind === 'eth-name') {
      return { registry: contracts.ethRegistry, label: parsed.label, parsed };
    }
    const subregistry = await readRegistry(contracts.ethRegistry, 'getSubregistry', [parsed.parentLabel]);
    if (subregistry === ZERO_ADDRESS) return null; // parent has no subregistry (yet)
    return { registry: subregistry, label: parsed.label, parsed };
  }

  /**
   * Deterministic addresses of the desk's two infra proxies (deployed or
   * not). NOTE: VerifiableFactory.predictProxyAddress takes the DEPLOYER
   * (not the implementation) — the CREATE2 salt is
   * keccak256(abi.encode(deployer, salt)) and the address is independent
   * of the implementation, so each purpose needs its own salt.
   */
  async function infraAddresses() {
    if (!account) throw new Error('ENSv2 client has no account configured (needed to predict proxy addresses)');
    const predict = (salt) =>
      publicClient.readContract({
        address: contracts.verifiableFactory, abi: factoryAbi,
        functionName: 'predictProxyAddress', args: [account.address, salt],
      });
    const [subregistry, resolver] = await Promise.all([
      predict(proxySalt('user-registry')),
      predict(proxySalt('permissioned-resolver')),
    ]);
    return { subregistry, resolver };
  }

  async function deployProxy(impl, salt, initData) {
    const hash = await writeAndWait({
      address: contracts.verifiableFactory, abi: factoryAbi,
      functionName: 'deployProxy', args: [impl, salt, initData],
    });
    const receipt = await publicClient.getTransactionReceipt({ hash });
    const [log] = parseEventLogs({ abi: factoryAbi, eventName: 'ProxyDeployed', logs: receipt.logs });
    if (!log) throw new Error(`no ProxyDeployed event in deploy transaction ${hash}`);
    return { proxy: log.args.proxyAddress, tx: hash };
  }

  /** Deploy the desk's UserRegistry + PermissionedResolver proxies if missing. Idempotent. */
  async function ensureInfra() {
    requireWallet();
    const { subregistry, resolver } = await infraAddresses();
    const hasCode = async (address) => {
      const code = await publicClient.getCode({ address });
      return code !== undefined && code !== '0x';
    };
    const txs = {};
    if (!(await hasCode(subregistry))) {
      const initData = encodeFunctionData({
        abi: userRegistryInitAbi, functionName: 'initialize',
        args: [[{ account: account.address, roleBitmap: USER_REGISTRY_ROOT_BITMAP }]],
      });
      const deployed = await deployProxy(contracts.userRegistryImpl, proxySalt('user-registry'), initData);
      if (getAddress(deployed.proxy) !== getAddress(subregistry)) {
        throw new Error(`UserRegistry proxy deployed at ${deployed.proxy}, predicted ${subregistry}`);
      }
      txs.userRegistry = deployed.tx;
    }
    if (!(await hasCode(resolver))) {
      const initData = encodeFunctionData({
        abi: resolverInitAbi, functionName: 'initialize',
        args: [[{ account: account.address, roleBitmap: RESOLVER_ROOT_BITMAP }], []],
      });
      const deployed = await deployProxy(contracts.permissionedResolverImpl, proxySalt('permissioned-resolver'), initData);
      if (getAddress(deployed.proxy) !== getAddress(resolver)) {
        throw new Error(`resolver proxy deployed at ${deployed.proxy}, predicted ${resolver}`);
      }
      txs.resolver = deployed.tx;
    }
    return { subregistry, resolver, txs };
  }

  return {
    account,
    publicClient,
    contracts,
    infraAddresses,
    ensureInfra,

    async balance() {
      if (!account) throw new Error('ENSv2 client has no account configured');
      return publicClient.getBalance({ address: account.address });
    },

    /** MockUSDC balance of the ENS wallet (the registrar's payment token). */
    async paymentBalance() {
      if (!account) throw new Error('ENSv2 client has no account configured');
      return publicClient.readContract({
        address: contracts.paymentToken, abi: erc20Abi, functionName: 'balanceOf', args: [account.address],
      });
    },

    async ownerOf(name) {
      const ctx = await registryContextFor(name);
      if (!ctx) return null;
      const state = await readRegistry(ctx.registry, 'getState', [BigInt(labelhash(ctx.label))]);
      // Status: 0 AVAILABLE, 1 RESERVED, 2 REGISTERED (IPermissionedRegistry.Status).
      return state.status === 2 ? state.latestOwner : null;
    },

    /** Registry state for a name: { status, expiry, latestOwner, tokenId, resource } or null. */
    async stateOf(name) {
      const ctx = await registryContextFor(name);
      if (!ctx) return null;
      return readRegistry(ctx.registry, 'getState', [BigInt(labelhash(ctx.label))]);
    },

    /** The subregistry stored for a `<label>.eth` name, or null. */
    async subregistryFor(label) {
      const sub = await readRegistry(contracts.ethRegistry, 'getSubregistry', [label]);
      return sub === ZERO_ADDRESS ? null : sub;
    },

    async resolverFor(name) {
      const ctx = await registryContextFor(name);
      if (!ctx) return null;
      const resolver = await readRegistry(ctx.registry, 'getResolver', [ctx.label]);
      return resolver === ZERO_ADDRESS ? null : resolver;
    },

    /** Point a name at a resolver (defaults to the desk's PermissionedResolver proxy). */
    async setResolver(name, resolver) {
      const target = resolver ?? (await infraAddresses()).resolver;
      const ctx = await registryContextFor(name);
      if (!ctx) throw new Error(`cannot set a resolver on ${name}: its parent has no subregistry`);
      return writeAndWait({
        address: ctx.registry, abi: registryAbi, functionName: 'setResolver',
        args: [BigInt(labelhash(ctx.label)), target],
      });
    },

    /** Read one text record through the name's resolver (ENSIP-10 resolve). Null when unset. */
    async readText(name, key) {
      const resolver = await this.resolverFor(name);
      if (!resolver) return null;
      const data = encodeFunctionData({
        abi: textProfileAbi, functionName: 'text', args: [namehash(name), key],
      });
      const result = await publicClient.readContract({
        address: resolver, abi: resolverAbi, functionName: 'resolve', args: [dnsEncodedName(name), data],
      });
      const value = decodeFunctionResult({ abi: textProfileAbi, functionName: 'text', data: result });
      return value === '' ? null : value;
    },

    /** Write one text record on the desk's PermissionedResolver proxy. Returns the tx hash. */
    async setText(name, key, value) {
      const resolver = (await this.resolverFor(name)) ?? (await infraAddresses()).resolver;
      return writeAndWait({
        address: resolver, abi: resolverAbi, functionName: 'setText',
        args: [dnsEncodedName(name), key, value],
      });
    },

    /** Write several text records on one name in a single transaction (resolver multicall). */
    async setTexts(name, entries) {
      const resolver = (await this.resolverFor(name)) ?? (await infraAddresses()).resolver;
      const dnsName = dnsEncodedName(name);
      const data = entries.map(([key, value]) =>
        encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [dnsName, key, value] }),
      );
      return writeAndWait({
        address: resolver, abi: resolverAbi, functionName: 'multicall', args: [data],
      });
    },

    /** Create a subname under a `<label>.eth` parent the wallet owns, in its UserRegistry. */
    async createSubname(parentName, label) {
      const parsed = parseEnsV2Name(parentName);
      if (parsed.kind !== 'eth-name') throw new Error(`createSubname parent must be a <label>.eth name, got ${parentName}`);
      const subregistry = await this.subregistryFor(parsed.label);
      if (!subregistry) throw new Error(`${parentName} has no subregistry; register it through ENSv2 first`);
      const parentState = await readRegistry(contracts.ethRegistry, 'getState', [BigInt(labelhash(parsed.label))]);
      const { resolver } = await infraAddresses();
      return writeAndWait({
        address: subregistry, abi: registryAbi, functionName: 'register',
        args: [label, account.address, ZERO_ADDRESS, resolver, REGISTRATION_ROLE_BITMAP, parentState.expiry],
      });
    },

    /** Set a registry's parent pointer (used once for the desk's UserRegistry). */
    async setParent(registry, parent, label) {
      return writeAndWait({
        address: registry, abi: registryAbi, functionName: 'setParent', args: [parent, label],
      });
    },

    async parentOf(registry) {
      const [parent, label] = await readRegistry(registry, 'getParent', []);
      return { parent, label };
    },

    async available(label) {
      return publicClient.readContract({
        address: contracts.ethRegistrar, abi: registrarAbi, functionName: 'isAvailable', args: [label],
      });
    },

    /** Register price in payment-token units (MockUSDC, 6 decimals) — NOT wei. */
    async rentPriceWei(label, durationSec) {
      const [base, premium] = await publicClient.readContract({
        address: contracts.ethRegistrar, abi: registrarAbi, functionName: 'getRegisterPrice',
        args: [label, BigInt(durationSec), contracts.paymentToken],
      });
      return base + premium;
    },

    /**
     * Full ENSv2 registration flow for a second-level .eth name:
     * deploy infra proxies -> point the UserRegistry at its parent ->
     * mint/approve MockUSDC -> commit -> poll until ripe -> register.
     * Returns { commitment, commitTx, registerTx, priceWei (token units),
     * paymentToken, subregistry, resolver, infraTxs }.
     */
    async registerEthName(label, { durationSec = 31_536_000, secret } = {}) {
      const wallet = requireWallet();
      const infra = await ensureInfra();
      const infraTxs = { ...infra.txs };

      // The UserRegistry learns its parent (ETH Registry, "<label>") so
      // upward walks can name it; resolution itself walks downward and
      // does not depend on this pointer.
      const parent = await this.parentOf(infra.subregistry);
      if (parent.parent === ZERO_ADDRESS) {
        infraTxs.setParent = await this.setParent(infra.subregistry, contracts.ethRegistry, label);
      }

      // Payment: the registrar pulls base+premium MockUSDC via
      // transferFrom. MockUSDC mint() is permissionless on Sepolia.
      const price = await this.rentPriceWei(label, durationSec);
      const balance = await this.paymentBalance();
      if (balance < price) {
        const mintAmount = 100n * 10n ** BigInt(contracts.paymentTokenDecimals);
        infraTxs.mint = await writeAndWait({
          address: contracts.paymentToken, abi: erc20Abi, functionName: 'mint',
          args: [account.address, mintAmount],
        });
      }
      const allowance = await publicClient.readContract({
        address: contracts.paymentToken, abi: erc20Abi, functionName: 'allowance',
        args: [account.address, contracts.ethRegistrar],
      });
      if (allowance < price) {
        infraTxs.approve = await writeAndWait({
          address: contracts.paymentToken, abi: erc20Abi, functionName: 'approve',
          args: [contracts.ethRegistrar, price * 4n], // headroom; mock token, premium only decays
        });
      }

      const registration = {
        label,
        owner: account.address,
        secret,
        subregistry: infra.subregistry,
        resolver: infra.resolver,
        duration: BigInt(durationSec),
        referrer: ZERO_BYTES32,
      };
      const commitment = await publicClient.readContract({
        address: contracts.ethRegistrar, abi: registrarAbi, functionName: 'makeCommitment',
        args: [
          registration.label, registration.owner, registration.secret,
          registration.subregistry, registration.resolver, registration.duration, registration.referrer,
        ],
      });
      const commitTx = await writeAndWait({
        address: contracts.ethRegistrar, abi: registrarAbi, functionName: 'commit', args: [commitment],
      });
      const minAge = await publicClient.readContract({
        address: contracts.ethRegistrar, abi: registrarAbi, functionName: 'MIN_COMMITMENT_AGE',
      });
      // Same head-lag race as the legacy client: poll THIS RPC's head
      // block timestamp until the commitment is provably ripe instead of
      // sleeping a fixed wall-clock duration.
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
      const registerTx = await writeAndWait({
        address: contracts.ethRegistrar, abi: registrarAbi, functionName: 'register',
        args: [
          registration.label, registration.owner, registration.secret,
          registration.subregistry, registration.resolver, registration.duration,
          contracts.paymentToken, registration.referrer,
        ],
      });
      return {
        commitment, commitTx, registerTx, priceWei: price,
        paymentToken: contracts.paymentToken,
        subregistry: infra.subregistry, resolver: infra.resolver, infraTxs,
      };
    },
  };
}
