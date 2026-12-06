import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {verifyTestnetEvidence} from './verify-evidence.mjs';
import {requestSigningBytes,recoveryRequestDigest} from '../../packages/protocol/src/request.ts';
import {decisionSigningBytes} from '../../apps/api/src/secure-service.mjs';

function address(key){
 const raw=key.export({type:'spki',format:'der'}).subarray(-32);
 const data=Buffer.concat([Buffer.from([48]),raw]);let crc=0;
 for(const b of data){crc^=b<<8;for(let i=0;i<8;i++)crc=(crc&32768)?((crc<<1)^4129)&65535:(crc<<1)&65535;}
 const all=Buffer.concat([data,Buffer.from([crc&255,crc>>8])]);
 let bits=0,n=0,out='',alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
 for(const b of all){n=(n<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(n>>>bits)&31];}}
 if(bits)out+=alphabet[(n<<(5-bits))&31];
 return out;
}
function actor(){
 const pair=generateKeyPairSync('ed25519');
 return {address:address(pair.publicKey),privateKey:pair.privateKey};
}
const sender=actor(),recipient=actor(),intruder=actor(),A='a'.repeat(64),B='b'.repeat(64),C='c'.repeat(64);
const now=1770000000,origin='http://127.0.0.1:8787';
function sepSign(message,key){
 const digest=createHash('sha256').update(Buffer.concat([Buffer.from('Stellar Signed Message:\n'),Buffer.from(message)])).digest();
 return sign(null,digest,key).toString('base64');
}
const operation=(hash,from,to,amount,asset={type:'native'})=>({
 type:'payment',transaction_hash:hash,transaction_successful:true,
 from,to,amount,asset_type:asset.type==='native'?'native':'credit_alphanum4',
 ...(asset.type==='credit'?{asset_code:asset.code,asset_issuer:asset.issuer}:{})
});
const records={
 [A]:{ledger:5,ops:[operation(A,sender.address,recipient.address,'10')]},
 [B]:{ledger:6,ops:[operation(B,recipient.address,sender.address,'4')]},
 [C]:{ledger:7,ops:[operation(C,recipient.address,sender.address,'6')]}
};
function client(data=records,network='testnet'){
 return {network,async lookup(hash){
  const x=data[hash];if(!x)throw Error('no_record');
  return {network,transaction:{hash,successful:true,operation_count:x.ops.length,source_account:x.ops[0].from,ledger:x.ledger},operations:x.ops};
 }};
}
async function fixture(){
 const request={version:1,domain:origin,network:'testnet',transactionHash:A,operationIndex:0,
  originalSender:sender.address,recipient:recipient.address,asset:{type:'native'},
  originalAmount:'10',requestedAmount:'10',returnDestination:sender.address,
  nonce:'d'.repeat(64),issuedAt:now,expiresAt:now+3600};
 const digest=await recoveryRequestDigest(request);
 const decision={digest,decision:'accept',nonce:'e'.repeat(64)};
 return {network:'testnet',sourceCommit:'f'.repeat(40),stagingRevision:'f'.repeat(40),
  request,requestSignature:sepSign(requestSigningBytes(request),sender.privateKey),
  decision,decisionSignature:sepSign(decisionSigningBytes({domain:origin,network:'testnet',...decision}),recipient.privateKey),
  transactions:{original:{hash:A,operationIndex:0},partial:{hash:B,operationIndex:0},final:{hash:C,operationIndex:0}}};
}
const verify=(bundle,p=client(),s=client())=>verifyTestnetEvidence(bundle,{primary:p,secondary:s,verifiedAt:'2026-12-06T00:00:00.000Z'});
test('authentic two-wallet SEP-53 signatures and 10 XLM => 4+6 independently checked operations',async()=>{
 const b=await fixture(),out=await verify(b);
 assert.equal(out.network,'testnet');assert.equal(out.totalReturnedStroops,'100000000');
 assert.equal(out.partial.amount,'4');assert.equal(out.final.amount,'6');
 assert.deepEqual([out.original.ledger,out.partial.ledger,out.final.ledger],[5,6,7]);
 assert.equal(out.senderSignatureValid,true);assert.equal(out.recipientAcceptanceSignatureValid,true);
 assert.equal(out.actualDeployedApiVerified,false);
 assert.equal(JSON.stringify(out).includes(b.requestSignature),false);
 assert.equal(JSON.stringify(out).includes(b.decisionSignature),false);
 assert.equal(JSON.stringify(out).includes(sender.address),false);
});
test('forged request and unauthorized recipient approval are rejected',async()=>{
 const b=await fixture();
 await assert.rejects(()=>verify({...b,requestSignature:sepSign(requestSigningBytes(b.request),intruder.privateKey)}),{code:'invalid_sender_signature'});
 await assert.rejects(()=>verify({...b,decisionSignature:sepSign(decisionSigningBytes({domain:origin,network:'testnet',...b.decision}),intruder.privateKey)}),{code:'invalid_recipient_signature'});
});
test('wrong network and non-independent clients cannot count as Testnet evidence',async()=>{
 const b=await fixture(),p=client();
 await assert.rejects(()=>verify({...b,network:'public'}),{code:'invalid_evidence_bundle'});
 await assert.rejects(()=>verify(b,p,p),{code:'independent_testnet_clients_required'});
 await assert.rejects(()=>verify(b,client(records,'public'),client()),{code:'independent_testnet_clients_required'});
});
test('reject duplicate operation IDs and contradictory staging revision',async()=>{
 const b=await fixture();
 await assert.rejects(()=>verify({...b,transactions:{...b.transactions,final:{...b.transactions.partial}}}),{code:'duplicate_operation'});
 await assert.rejects(()=>verify({...b,stagingRevision:'0'.repeat(40)}),{code:'staging_revision_mismatch'});
});
test('wrong refund issuer and destination fail closed',async()=>{
 const b=await fixture();
 const wrongIssuer=structuredClone(records);
 wrongIssuer[B].ops[0]={...wrongIssuer[B].ops[0],asset_type:'credit_alphanum4',
  asset_code:'USD',asset_issuer:recipient.address};
 await assert.rejects(()=>verify(b,client(wrongIssuer),client(wrongIssuer)),{code:'mismatch'});
 const wrongDestination=structuredClone(records);
 wrongDestination[B].ops[0]={...wrongDestination[B].ops[0],to:intruder.address};
 await assert.rejects(()=>verify(b,client(wrongDestination),client(wrongDestination)),{code:'mismatch'});
});
test('provider disagreement on amounts, account details or ledger fails closed',async()=>{
 const b=await fixture(),different=structuredClone(records);
 different[B].ops[0]={...different[B].ops[0],amount:'5'};
 await assert.rejects(()=>verify(b,client(),client(different)),{code:'independent_provider_disagreement'});
 const fork=structuredClone(records);fork[B].ledger=999;
 await assert.rejects(()=>verify(b,client(),client(fork)),{code:'independent_provider_disagreement'});
});
test('non-exact final amount and missing history do not produce passing evidence',async()=>{
 const b=await fixture(),partial=structuredClone(records);
 partial[C].ops[0]={...partial[C].ops[0],amount:'5'};
 await assert.rejects(()=>verify(b,client(partial),client(partial)),{code:'incorrect_partial_and_final_amounts'});
 const missing=structuredClone(records);delete missing[C];
 await assert.rejects(()=>verify(b,client(missing),client(missing)),/no_record/);
});
test('unsigned and fabricated authorization manifest cannot be accepted',async()=>{
 const b=await fixture();
 await assert.rejects(()=>verify({...b,decisionSignature:''}),{code:'invalid_evidence_bundle'});
 await assert.rejects(()=>verify({...b,seed:'S_DO_NOT_COMMIT'}),{code:'private_material_disallowed'});
 const mismatch=structuredClone(b);
 mismatch.request={...mismatch.request,nonce:'0'.repeat(64)};
 await assert.rejects(()=>verify(mismatch),{code:'request_identity_mismatch'});
});
