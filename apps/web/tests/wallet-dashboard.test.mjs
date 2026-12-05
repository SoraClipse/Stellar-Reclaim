import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {WalletDashboard, renderWalletDashboard} from '../src/wallet-dashboard.ts';

const A = 'G' + 'A'.repeat(55);
const B = 'G' + 'B'.repeat(55);
const summary = account => ({account, network: 'testnet',
  balances: [{asset: 'XLM', amount: '12.0000001'}],
  recoveries: [{id: 'recovery-1', status: 'requested', asset: 'XLM', amount: '2'}]});
const fixture = {load: async account => summary(account)};
const tick = () => new Promise(resolve => setImmediate(resolve));

test('disconnected, loading and ready states include Testnet and summary data', async () => {
  let release;
  const dashboard = new WalletDashboard({load: () => new Promise(resolve => {release = resolve;})});
  assert.equal(dashboard.snapshot.state, 'disconnected');
  const pending = dashboard.selectAccount(A);
  assert.deepEqual([dashboard.snapshot.state, dashboard.snapshot.network], ['loading', 'testnet']);
  release(summary(A));
  await pending;
  assert.equal(dashboard.snapshot.state, 'ready');
  assert.deepEqual(dashboard.snapshot.summary.balances, summary(A).balances);
  assert.equal(dashboard.snapshot.summary.recoveries.length, 1);
  dashboard.disconnect();
  assert.deepEqual([dashboard.snapshot.state, dashboard.snapshot.account, dashboard.snapshot.summary],
    ['disconnected', null, null]);
});

test('account switch clears private state immediately and rejects late previous responses', async () => {
  let resolveA;
  let signalA;
  const dashboard = new WalletDashboard({load: (account, signal) => account === A
    ? new Promise(resolve => {resolveA = resolve; signalA = signal;})
    : Promise.resolve(summary(account))});
  const old = dashboard.selectAccount(A);
  const newer = dashboard.selectAccount(B);
  assert.equal(signalA.aborted, true);
  assert.equal(dashboard.snapshot.account, B);
  assert.equal(dashboard.snapshot.summary, null);
  await newer;
  resolveA(summary(A));
  await old;
  assert.equal(dashboard.snapshot.summary.account, B);
  assert.equal(dashboard.snapshot.summary.balances[0].amount, '12.0000001');
});

test('disconnect aborts pending work and prevents stale resurrection', async () => {
  let complete;
  const dashboard = new WalletDashboard({load: () => new Promise(resolve => {complete = resolve;})});
  const pending = dashboard.selectAccount(A);
  dashboard.disconnect();
  complete(summary(A));
  await pending;
  assert.equal(dashboard.snapshot.state, 'disconnected');
});

test('invalid, mismatched, public-network and rejected summaries fail closed', async () => {
  const invalid = new WalletDashboard(fixture);
  await invalid.selectAccount('not-an-account');
  assert.equal(invalid.snapshot.state, 'error');
  assert.equal(invalid.snapshot.account, null);
  const mismatched = new WalletDashboard({load: async () => summary(B)});
  await mismatched.selectAccount(A);
  assert.equal(mismatched.snapshot.state, 'error');
  assert.equal(mismatched.snapshot.summary, null);
  const publicNetwork = new WalletDashboard({load: async () => ({...summary(A), network: 'public'})});
  await publicNetwork.selectAccount(A);
  assert.equal(publicNetwork.snapshot.state, 'error');
  const rejected = new WalletDashboard({load: async () => {throw Error('secret provider details');}});
  await rejected.selectAccount(A);
  assert.equal(rejected.snapshot.error, 'Unable to load wallet dashboard');
  const invalidAmount = new WalletDashboard({load: async () =>
    ({...summary(A), balances: [{asset: 'XLM', amount: '-3'}]})});
  await invalidAmount.selectAccount(A);
  assert.equal(invalidAmount.snapshot.state, 'error');
});

test('returned snapshots are defensive copies', async () => {
  const dashboard = new WalletDashboard(fixture);
  await dashboard.selectAccount(A);
  const first = dashboard.snapshot;
  first.summary.balances[0].amount = '999';
  assert.equal(dashboard.snapshot.summary.balances[0].amount, '12.0000001');
});

test('renderer uses textContent and handles empty, disconnected and error states', async () => {
  const originalDocument = globalThis.document;
  const nodes = [];
  globalThis.document = {createElement: tag => ({
    tag, children: [], append(child) {this.children.push(child);},
    set textContent(value) {this.text = value;}, get textContent() {return this.text;}
  })};
  const root = {children: [], append(node) {this.children.push(node);},
    replaceChildren() {this.children = [];}};
  try {
    renderWalletDashboard(root, new WalletDashboard(fixture).snapshot);
    assert.match(root.children.map(node => node.text).join(' '), /Connect a wallet/);
    renderWalletDashboard(root, {state: 'error', account: A, network: 'testnet',
      summary: null, error: 'Unable to load wallet dashboard'});
    assert.match(root.children.map(node => node.text).join(' '), /Unable to load/);
    const account = new WalletDashboard({load: async id => ({
      ...summary(id), balances: [], recoveries: []})});
    await account.selectAccount(A);
    renderWalletDashboard(root, account.snapshot);
    assert.match(root.children.map(node => node.text).join(' '), /No balance data/);
    assert.match(root.children.map(node => node.text).join(' '), /No recovery summaries/);
    assert.match(root.children.map(node => node.text).join(' '), /Testnet/);
    assert.equal(root.children.every(node => typeof node.text === 'string'), true);
  } finally {globalThis.document = originalDocument;}
});
