import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packetToBytes } from 'viem/ens';
import { encodeFunctionData, parseAbi } from 'viem';
import {
  createEnsV2Client,
  dnsEncodedName,
  parseEnsV2Name,
  proxySalt,
  factoryAbi,
  SEPOLIA_ENS_V2,
  REGISTRY_ROLES,
  REGISTRATION_ROLE_BITMAP,
  USER_REGISTRY_ROOT_BITMAP,
  RESOLVER_ROLES,
  RESOLVER_ROOT_BITMAP,
} from '../src/ens-v2.mjs';
import { createEnsClientForMode } from '../src/ens-factory.mjs';
import {
  EnsTierStore,
  EnsRecordMissing,
  FILER_TEXT_KEYS,
  DESK_TEXT_KEYS,
} from '../src/tiers.mjs';
import { checklistHash } from '../src/checklist.mjs';
import { FEE_SCHEDULE } from '../src/fees.mjs';

test('ENSv2 deployment constants match the ENS docs Sepolia table', () => {
  // docs.ens.domains/learn/deployments, Sepolia (ENSv2), contracts-v2 @ 07e55a05.
  assert.equal(SEPOLIA_ENS_V2.ethRegistry, '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4');
  assert.equal(SEPOLIA_ENS_V2.ethRegistrar, '0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3');
  assert.equal(SEPOLIA_ENS_V2.verifiableFactory, '0xda70306c98e97ece36f997a21368e53298572991');
  assert.equal(SEPOLIA_ENS_V2.paymentToken, '0x240b0316df57887dbbe58b586508b19e633a14aa');
});

test('registry role bitmaps match RegistryRolesLib', () => {
  // RegistryRolesLib: ROLE_REGISTRAR = 1<<0, ROLE_SET_RESOLVER = 1<<24,
  // ROLE_CAN_TRANSFER_ADMIN = (1<<28)<<128, admin variants shift by 128.
  assert.equal(REGISTRY_ROLES.REGISTRAR, 1n);
  assert.equal(REGISTRY_ROLES.SET_RESOLVER, 1n << 24n);
  assert.equal(REGISTRY_ROLES.CAN_TRANSFER_ADMIN, (1n << 28n) << 128n);
  // The bitmap the ETH Registrar grants at registration (ETHRegistrar.sol
  // REGISTRATION_ROLE_BITMAP): set-subregistry + set-resolver (+admins)
  // and can-transfer-admin.
  const expected =
    (1n << 20n) | ((1n << 20n) << 128n) |
    (1n << 24n) | ((1n << 24n) << 128n) |
    ((1n << 28n) << 128n);
  assert.equal(REGISTRATION_ROLE_BITMAP, expected);
  // The desk's own UserRegistry root grant must include the registrar role
  // (subname creation) and the upgrade role (UUPS proxy), with admins.
  assert.notEqual(USER_REGISTRY_ROOT_BITMAP & REGISTRY_ROLES.REGISTRAR, 0n);
  assert.notEqual(USER_REGISTRY_ROOT_BITMAP & REGISTRY_ROLES.UPGRADE, 0n);
  assert.notEqual(USER_REGISTRY_ROOT_BITMAP & (REGISTRY_ROLES.REGISTRAR << 128n), 0n);
});

test('resolver role bitmaps match PermissionedResolverLib', () => {
  // PermissionedResolverLib: ROLE_SET_TEXT = 1<<4, ROLE_LINK = 1<<28.
  assert.equal(RESOLVER_ROLES.SET_TEXT, 1n << 4n);
  assert.equal(RESOLVER_ROLES.LINK, 1n << 28n);
  assert.notEqual(RESOLVER_ROOT_BITMAP & RESOLVER_ROLES.SET_TEXT, 0n);
  assert.notEqual(RESOLVER_ROOT_BITMAP & (RESOLVER_ROLES.SET_TEXT << 128n), 0n);
});

test('parseEnsV2Name splits the two supported shapes and refuses deeper names', () => {
  assert.deepEqual(parseEnsV2Name('berkasbenar.eth'), { kind: 'eth-name', label: 'berkasbenar' });
  assert.deepEqual(parseEnsV2Name('careful.berkasbenar.eth'), {
    kind: 'subname', label: 'careful', parentLabel: 'berkasbenar',
  });
  assert.throws(() => parseEnsV2Name('a.b.berkasbenar.eth'), /only handles/);
  assert.throws(() => parseEnsV2Name('berkasbenar.xyz'), /only handles/);
});

test('proxy salts are deterministic per purpose and distinct', () => {
  assert.equal(proxySalt('user-registry'), proxySalt('user-registry'));
  assert.notEqual(proxySalt('user-registry'), proxySalt('permissioned-resolver'));
});

test('factory prediction takes (deployer, salt), NOT the implementation', () => {
  // VerifiableFactory.predictProxyAddress(address deployer, uint256 salt):
  // the CREATE2 salt is keccak256(abi.encode(deployer, salt)) and the
  // address is implementation-independent. Passing an implementation
  // address as the first argument predicts a phantom address (this exact
  // mistake failed the first live setup run; the deployed proxy landed
  // elsewhere). Pin the parameter names so the ABI cannot drift back.
  const predict = factoryAbi.find((e) => e.name === 'predictProxyAddress');
  assert.deepEqual(predict.inputs.map((i) => i.name), ['deployer', 'salt']);
});

test('DNS wire encoding used for resolver calls is the canonical packet form', () => {
  // PermissionedResolver setters/resolve take DNS-encoded names:
  // <len><label>...<0>. This is what keys records by namehash on chain.
  const bytes = packetToBytes('careful.berkasbenar.eth');
  const expected = [
    7, ...Buffer.from('careful'),
    11, ...Buffer.from('berkasbenar'),
    3, ...Buffer.from('eth'),
    0,
  ];
  assert.deepEqual([...bytes], expected);
});

test('dnsEncodedName hex-encodes the packet so ABI encoding stays valid hex', () => {
  // Regression: passing packetToBytes' Uint8Array straight into a
  // `bytes` argument makes this viem version emit comma-joined decimal
  // text inside the calldata (RPC: "cannot unmarshal invalid hex
  // string"), which killed the first live desk-rules write. The client
  // must hand the encoder a hex string instead.
  assert.equal(dnsEncodedName('berkasbenar.eth'), '0x0b6265726b617362656e61720365746800');
  const abi = parseAbi(['function setText(bytes name, string key, string value)']);
  const data = encodeFunctionData({
    abi, functionName: 'setText', args: [dnsEncodedName('berkasbenar.eth'), 'k', 'v'],
  });
  assert.match(data, /^0x[0-9a-f]+$/);
  assert.ok(data.includes('0b6265726b617362656e61720365746800'));
});

test('factory selects the client implementation by mode', () => {
  const v2 = createEnsClientForMode({ mode: 'v2', rpcUrl: 'http://localhost:0' });
  assert.equal(v2.contracts.ethRegistrar, SEPOLIA_ENS_V2.ethRegistrar);
  const v1 = createEnsClientForMode({ mode: 'v1', rpcUrl: 'http://localhost:0' });
  assert.equal(v1.contracts.controller, '0xfb3cE5D01e0f33f41DbB39035dB9745962F1f968');
  // A read-only v2 client refuses a registration write before any
  // network access (the wallet check comes first in registerEthName).
  return assert.rejects(
    () => v2.registerEthName('berkasbenar', { secret: `0x${'00'.repeat(32)}` }),
    /read-only/,
  );
});

test('read-only v2 client construction needs no key and no network', () => {
  const client = createEnsV2Client({ rpcUrl: 'http://localhost:0' });
  assert.equal(client.account, null);
  return assert.rejects(() => client.balance(), /no account/);
});

// The tier store is client-agnostic: prove it against a fake shaped like
// the v2 client (its readText returns null for unset records, exactly
// like the ENSIP-10 read path does for empty text records).
function fakeV2Client(seed = {}) {
  const texts = new Map(Object.entries(seed));
  return {
    texts,
    async readText(name, key) {
      return texts.get(`${name}|${key}`) ?? null;
    },
    async setTexts(name, entries) {
      for (const [key, value] of entries) texts.set(`${name}|${key}`, value);
      return '0xfaketx';
    },
  };
}

const DESK_NAME = 'berkasbenar.eth';
const CAREFUL = '0.0.1111';

test('EnsTierStore runs unchanged on the v2 client surface', async () => {
  const client = fakeV2Client({
    [`careful.${DESK_NAME}|${FILER_TEXT_KEYS.attempts}`]: '2',
    [`careful.${DESK_NAME}|${FILER_TEXT_KEYS.firstPasses}`]: '2',
    [`${DESK_NAME}|${DESK_TEXT_KEYS.checklistHash}`]: checklistHash(),
    [`${DESK_NAME}|${DESK_TEXT_KEYS.feeSchedule}`]: JSON.stringify(FEE_SCHEDULE),
    [`${DESK_NAME}|${DESK_TEXT_KEYS.hcsTopic}`]: '0.0.11710053',
    [`${DESK_NAME}|${DESK_TEXT_KEYS.poolToken}`]: '0.0.0',
  });
  const store = new EnsTierStore({
    deskEnsName: DESK_NAME,
    filerNameFor: () => `careful.${DESK_NAME}`,
    client,
    knownFilerIds: [CAREFUL],
  });
  assert.deepEqual(await store.getRecord(CAREFUL), { attempts: 2, firstPasses: 2 });
  assert.deepEqual(await store.recordAttempt(CAREFUL, { firstPass: true }), { attempts: 3, firstPasses: 3 });
  const rules = await store.assertDeskRules({ checklistHash: checklistHash(), feeSchedule: FEE_SCHEDULE });
  assert.equal(rules.hcsTopic, '0.0.11710053');
});

test('EnsTierStore still refuses loudly when the v2 surface has no record', async () => {
  const store = new EnsTierStore({
    deskEnsName: DESK_NAME,
    filerNameFor: () => `careful.${DESK_NAME}`,
    client: fakeV2Client({}),
    knownFilerIds: [CAREFUL],
  });
  await assert.rejects(() => store.getRecord(CAREFUL), EnsRecordMissing);
});
