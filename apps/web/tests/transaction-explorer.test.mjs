import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectPayment, mountTransactionExplorer} from '../src/transaction-explorer.ts';
import {fixturePort} from '../src/transaction-fixtures.ts';
test('exact amounts, issuer and original operation index survive selection', async () => {
  const page = await fixturePort.load('second', new AbortController().signal);
  const tx = page.transactions[0];
  assert.deepEqual(selectPayment(tx, 2), {network: 'testnet', transactionHash: tx.hash,
    operationIndex: 2, amount: '123456789.1234567', asset: {type: 'credit', code: 'USD', issuer: 'G' + 'A'.repeat(55)}});
  assert.equal(selectPayment(tx, 0), null);
});
test('unsupported, failed, duplicate and malformed operations cannot be selected', async () => {
  const {transactions: [tx]} = await fixturePort.load(null, new AbortController().signal);
  assert.equal(selectPayment(tx, 1), null);
  const op = tx.operations[0];
  for (const patch of [{type:'path_payment_strict_send'}, {successful:false}, {amount:'0'},
    {amount:'1.00000001'}, {amount:'922337203685.4775808'}, {asset:{type:'credit',code:'USD',issuer:'bad'}}]) {
    assert.equal(selectPayment({...tx, operations:[{...op,...patch}]}, 0), null);
  }
  assert.equal(selectPayment({...tx, successful:false}, 0), null);
  assert.equal(selectPayment({...tx, operations:[op,op]}, 0), null);
  assert.equal(selectPayment(tx, 0).amount, '0.0000001');
});
class Element {
  children = []; textContent = ''; disabled = false;
  constructor(tag, doc) { this.tag = tag; this.ownerDocument = doc; }
  append(el) { this.children.push(el); }
  replaceChildren() { this.children = []; }
  setAttribute() {}
}
const doc = {createElement(tag) { return new Element(tag, doc); }};
const find = (root, label) => root.textContent === label ? root : root.children.map(c => find(c,label)).find(Boolean);
const flush = () => new Promise(resolve => setImmediate(resolve));
test('picker disables unsupported operations, paginates and clears selection', async () => {
  const root = doc.createElement('div'), selections = [];
  const dispose = mountTransactionExplorer(root, fixturePort, s => selections.push(s));
  await flush();
  assert.equal(find(root,'Select operation 1').disabled,true);
  find(root,'Select operation 0').onclick();
  assert.equal(selections.at(-1).operationIndex,0);
  find(root,'Next').onclick();
  await flush();
  assert.equal(selections.at(-1),null);
  assert.equal(find(root,'Next').disabled,true);
  find(root,'Select operation 2').onclick();
  assert.equal(selections.at(-1).operationIndex,2);
  find(root,'Previous').onclick();
  await flush();
  assert.ok(find(root,'Select operation 0'));
  dispose();
  assert.equal(root.children.length,0);
});
