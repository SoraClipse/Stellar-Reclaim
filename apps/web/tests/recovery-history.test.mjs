import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RecoveryHistory, historyRow} from '../src/recovery-history.ts';
const account = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const entry = {sender: account, network: 'testnet', id: 'one', amountStroops: '10000001', createdAt: 100, expiresAt: 200, events: []};
const accept = {id:'accept', action:'accept', actor:'recipient', at:110, reason:'consent'};
const refund = {id:'refund', action:'refund', actor:'settlement', at:120, reason:'verified', amountStroops:'1', operationKey:'testnet:'+'a'.repeat(64)+':0'};
test('exact partial and full amounts', () => {
  const partial = historyRow({...entry, events:[accept,refund]}, account, 150);
  assert.equal(partial.refunded,'0.0000001');
  assert.equal(partial.remaining,'1');
  assert.equal(partial.state.status,'partially_refunded');
  const full = historyRow({...entry, events:[accept,refund,{...refund,id:'second',amountStroops:'10000000',operationKey:'testnet:'+'b'.repeat(64)+':0'}]},account,150);
  assert.equal(full.state.status,'refunded');
  assert.equal(full.remaining,'0');
});
test('expired and declined states', () => {
  assert.equal(historyRow(entry,account,200).state.status,'expired');
  assert.equal(historyRow({...entry,events:[{...accept,action:'decline'}]},account,300).state.status,'declined');
});
test('authenticated pagination and end of results', async () => {
  const calls = [];
  const history = new RecoveryHistory({page:async (session,cursor) => {
    calls.push([session,cursor]);
    return cursor ? {entries:[{...entry,id:'two'}],nextCursor:null} : {entries:[entry],nextCursor:'next'};
  }},()=>150);
  await assert.rejects(history.next(),/Authentication/);
  history.connect(account,'token');
  assert.equal((await history.next()).length,1);
  assert.equal((await history.next()).length,2);
  await history.next();
  assert.deepEqual(calls,[['token',null],['token','next']]);
});
test('disconnect discards stale response', async () => {
  let release;
  const history = new RecoveryHistory({page:()=>new Promise(resolve=>{release=resolve;})},()=>150);
  history.connect(account,'token');
  const pending = history.next();
  history.disconnect();
  release({entries:[entry],nextCursor:null});
  await assert.rejects(pending,/session changed/);
  assert.deepEqual(history.snapshot(),[]);
});
test('rejects foreign history and overpayment', () => {
  assert.throws(()=>historyRow({...entry,sender:'foreign'},account,150),/scope/);
  assert.throws(()=>historyRow({...entry,events:[accept,{...refund,amountStroops:'10000002'}]},account,150));
});
