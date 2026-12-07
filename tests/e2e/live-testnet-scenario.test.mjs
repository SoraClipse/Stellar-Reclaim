import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {StrKey} from '@stellar/stellar-sdk';
import {verifyScenario} from './live-testnet-scenario.mjs';
const A='a'.repeat(64),B='b'.repeat(64),C='c'.repeat(64);
const account=()=>StrKey.encodeEd25519PublicKey(generateKeyPairSync('ed25519').publicKey.export({format:'der',type:'spki'}).subarray(-32));
const original=account(),recipient=account();
const source={
 [A]:{ledger:10,from:original,to:recipient,amount:'10'},
 [B]:{ledger:11,from:recipient,to:original,amount:'4'},
 [C]:{ledger:12,from:recipient,to:original,amount:'6'}
};
const manifest={network:'testnet',transactions:{
 original:{hash:A,operationIndex:0},partial:{hash:B,operationIndex:0},final:{hash:C,operationIndex:0}}};
function client(data=source){return {network:'testnet',lookup:async hash=>{
 const r=data[hash];if(!r)throw Error('Missing transaction');
 return {network:'testnet',transaction:{hash,successful:true,ledger:r.ledger,operation_count:1,source_account:r.from},
  operations:[{type:'payment',transaction_hash:hash,transaction_successful:true,from:r.from,to:r.to,
   amount:r.amount,asset_type:'native'}]};
}};}
test('read-only runner returns accurate operation indexes, amounts and explicit limitations',async()=>{
 const result=await verifyScenario(manifest,{client:client(),checkedAt:'2026-12-07T00:00:00Z'});
 assert.equal(result.totalReturnedStroops,'100000000');
 assert.deepEqual([result.original.operationIndex,result.partial.operationIndex,result.final.operationIndex],[0,0,0]);
 assert.equal(result.actualDeployedApiVerified,false);
 assert.equal(result.actualRecipientAcceptanceVerified,false);
 assert.equal(result.actualSignedRequestVerified,false);
 assert.equal(JSON.stringify(result).includes(original),false);
});
test('rejects invalid operation indexes, non-Testnet and duplicate references',async()=>{
 await assert.rejects(()=>verifyScenario({...manifest,network:'public'},{client:client()}),/Testnet/);
 await assert.rejects(()=>verifyScenario({...manifest,transactions:{...manifest.transactions,partial:{hash:A,operationIndex:0}}},{client:client()}),/Duplicate/);
 await assert.rejects(()=>verifyScenario({...manifest,transactions:{...manifest.transactions,final:{hash:C,operationIndex:-1}}},{client:client()}),/index/);
});
test('rejects mismatched amounts, destination, provider absence and wrong ledger order',async()=>{
 const altered=structuredClone(source);altered[C].amount='7';
 await assert.rejects(()=>verifyScenario(manifest,{client:client(altered)}),/amount/);
 const redirected=structuredClone(source);redirected[B].to=recipient;
 await assert.rejects(()=>verifyScenario(manifest,{client:client(redirected)}),{code:'mismatch'});
 const reversed=structuredClone(source);reversed[B].ledger=99;
 await assert.rejects(()=>verifyScenario(manifest,{client:client(reversed)}),/order/);
 await assert.rejects(()=>verifyScenario(manifest,{client:{network:'public',lookup:async()=>{}}}),/Testnet/);
});
