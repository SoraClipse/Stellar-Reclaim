import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {RecoveryComposer} from '../src/recovery-composer.ts';
import {requestSigningBytes} from '../../../packages/protocol/src/request.ts';

const account = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const hash = 'a'.repeat(64);
const input = {account, hash, index: 0, amount: '12', expiresAt: 1800000300};
function setup(overrides = {}) {
  const payment = {network: 'testnet', transactionHash: hash, operationIndex: 0,
    type: 'payment', source: account, destination: account, amount: '12.3456789',
    stroops: '123456789', asset: {type: 'native'}};
  return new RecoveryComposer('https://reclaim.example', {
    lookup: async () => payment, now: () => 1800000000, nonce: () => '1'.repeat(64),
    sign: async () => 'a'.repeat(128), submit: async () => ({digest: 'b'.repeat(64)}),
    ...overrides
  });
}
test('signs exact canonical reviewed bytes and submits the same request', async () => {
  let bytes, submitted;
  const composer = setup({sign: async (_, value) => {bytes = value; return 'a'.repeat(128);},
    submit: async request => {submitted = request; return {digest: 'b'.repeat(64)};}});
  const preview = await composer.preview(input);
  assert.equal(preview.originalAmount, '12.3456789');
  assert.equal(preview.expiresAt, input.expiresAt);
  await composer.confirm(account);
  assert.deepEqual(bytes, requestSigningBytes(preview));
  assert.deepEqual(submitted, preview);
  await assert.rejects(composer.preview(input), /Duplicate/);
});
test('rejects overclaims, invalid references and expiry', async () => {
  for (const patch of [{amount: '13'}, {index: -1}, {expiresAt: 1800000000}]) {
    await assert.rejects(setup().preview({...input, ...patch}));
  }
});
test('rejects wrong network and account', async () => {
  await assert.rejects(setup({lookup: async () => ({network: 'public'})}).preview(input));
  const composer = setup();
  await composer.preview(input);
  await assert.rejects(composer.confirm('wrong'), /Invalid/);
});
test('preview mutation cannot change signed request', async () => {
  let submitted;
  const composer = setup({submit: async request => {submitted = request; return {digest: 'b'.repeat(64)};}});
  const preview = await composer.preview(input);
  preview.requestedAmount = '1';
  await composer.confirm(account);
  assert.equal(submitted.requestedAmount, '12');
});
test('rejects concurrent confirmation and malformed signatures', async () => {
  let release;
  const composer = setup({sign: () => new Promise(resolve => {release = resolve;})});
  await composer.preview(input);
  const pending = composer.confirm(account);
  await assert.rejects(composer.confirm(account), /busy/);
  release('invalid');
  await assert.rejects(pending, /signature/);
});
