import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TransactionBuilder,Networks,StrKey,Asset} from '@stellar/stellar-sdk';
import {buildUnsignedTestnetPayment,StellarSdkTestnetAdapter} from '../src/stellar-sdk-adapter.ts';
import {StellarLedgerClient} from '../src/client.ts';
import {normalizePayment} from '../src/normalize.ts';
const a='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const b='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
const hash='a'.repeat(64);
test('official Stellar SDK builds unsigned Testnet XDR without rounding amounts or signing',()=>{
  assert.equal(StrKey.isValidEd25519PublicKey(a),true);
  const tx=buildUnsignedTestnetPayment({source:a,destination:b,sequence:'5',amount:'1.1234567',asset:{type:'native'}});
  assert.equal(tx.networkPassphrase,Networks.TESTNET);
  assert.equal(tx.amount,'1.1234567');
  const decoded=TransactionBuilder.fromXDR(tx.xdr,Networks.TESTNET);
  assert.equal(decoded.operations.length,1);
  assert.equal(decoded.operations[0].type,'payment');
  assert.equal(decoded.operations[0].amount,'1.1234567');
  assert.equal(decoded.operations[0].destination,b);
  assert.equal(decoded.operations[0].asset.getCode(),Asset.native().getCode());
  assert.equal(decoded.signatures.length,0);
});
test('issued assets preserve exact identity; invalid amounts, accounts and sequences fail closed',()=>{
  const tx=buildUnsignedTestnetPayment({source:a,destination:b,sequence:'0',amount:'0.0000001',asset:{type:'credit',code:'USDC',issuer:a}});
  const op=TransactionBuilder.fromXDR(tx.xdr,Networks.TESTNET).operations[0];
  assert.equal(op.amount,'0.0000001');
  assert.equal(op.asset.getCode(),'USDC');assert.equal(op.asset.getIssuer(),a);
  for(const amount of ['0','1e3','1.00000001','-1','1.'])assert.throws(()=>buildUnsignedTestnetPayment({source:a,destination:b,sequence:'0',amount,asset:{type:'native'}}));
  assert.throws(()=>buildUnsignedTestnetPayment({source:'invalid',destination:b,sequence:'0',amount:'1',asset:{type:'native'}}));
  assert.throws(()=>buildUnsignedTestnetPayment({source:a,destination:b,sequence:'-1',amount:'1',asset:{type:'native'}}));
  assert.throws(()=>buildUnsignedTestnetPayment({source:a,destination:b,sequence:'0',amount:'1',asset:{type:'credit',code:'USDC',issuer:'invalid'}}));
});
test('SDK adapter preserves existing hardened Horizon fixture parity and denies mainnet',async()=>{
  const operation={type:'payment',transaction_hash:hash,transaction_successful:true,paging_token:'100',from:a,to:b,amount:'4.5000001',asset_type:'native'};
  const response=async url=>{
    const u=new URL(url),path=u.pathname+u.search;
    const body=path==='/'?{network_passphrase:Networks.TESTNET}:
      path==='/transactions/'+hash?{hash,successful:true,ledger:155,operation_count:1,source_account:a}:
      path==='/transactions/'+hash+'/operations?limit=100'?{_embedded:{records:[operation]}}:{};
    return Response.json(body);
  };
  const ledger=new StellarLedgerClient('testnet',response,1);
  const expected=normalizePayment(await ledger.lookup(hash),0);
  const adapter=new StellarSdkTestnetAdapter(ledger);
  assert.deepEqual(await adapter.payment(hash,0),expected);
  assert.equal(expected.stroops,'45000001');
  await assert.rejects(adapter.payment(hash,100),/index/i);
  assert.throws(()=>new StellarSdkTestnetAdapter(new StellarLedgerClient('public',response,1)),/Testnet-only/);
});
