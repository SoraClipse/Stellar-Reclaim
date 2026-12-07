import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {RecoveryStorage} from '../src/storage.mjs';
import {RepaymentProposalService,proposalSigningBytes,acknowledgementSigningBytes} from '../src/repayment-proposals.mjs';
const H=n=>n.toString(16).padStart(64,'0');
const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
const origin='https://reclaim.example.org',digest=H(77);
function fixture({overrideVerify=null}={}){
 const dir=mkdtempSync(join(tmpdir(),'proposal57-')),st=new RecoveryStorage(join(dir,'database.sqlite'));
 const request={network:'testnet',transactionHash:H(500),operationIndex:0,originalSender:A,recipient:B,
   returnDestination:A,originalAmount:'10',requestedAmount:'10',asset:{type:'native'},expiresAt:5000};
 st.db.prepare('INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run(digest,'testnet',H(500),0,A,B,H(2),JSON.stringify(request),'signature',5000);
 let now=1000,verify=async(account,sig,bytes)=>sig===Buffer.from(bytes).toString('hex')&&[A,B].includes(account);
 const service=new RepaymentProposalService(st.db,{origin,now:()=>now,verify:overrideVerify??verify});
 return {service,now(v){now=v;},close(){st.close();rmSync(dir,{recursive:true,force:true});}};
}
const proposal=()=>({version:1,domain:origin,network:'testnet',digest,recipient:B,sender:A,purpose:'voluntary_repayment',nonce:H(900),
 issuedAt:1000,expiresAt:1150,installments:[{dueAt:1600,amountStroops:'40000000'},{dueAt:1700,amountStroops:'60000000'}]});
test('signed recipient proposals require sender-signed acknowledgement; never trigger debit',async()=>{
 const f=fixture();try{
  const p=proposal(),signature=Buffer.from(proposalSigningBytes(p)).toString('hex');
  await assert.rejects(f.service.propose({actor:A,proposal:p,signature}),/unauthorized_or_expired/);
  const result=await f.service.propose({actor:B,proposal:p,signature});
  assert.equal(result.automatedDebit,false);
  assert.equal(result.enforceableDebt,false);
  assert.equal(f.service.status({actor:B,proposalId:result.proposalId}).status,'awaiting_sender_acknowledgement');
  await assert.rejects(f.service.propose({actor:B,proposal:p,signature}),/replayed/);
  const ack={domain:origin,network:'testnet',digest,proposalId:result.proposalId,sender:A,nonce:H(902),issuedAt:1000,expiresAt:1100};
  const signedAck=Buffer.from(acknowledgementSigningBytes(ack)).toString('hex');
  await assert.rejects(f.service.acknowledge({actor:B,ack,signature:signedAck}),/unauthorized/);
  assert.equal((await f.service.acknowledge({actor:A,ack,signature:signedAck})).status,'acknowledged');
  await assert.rejects(f.service.acknowledge({actor:A,ack,signature:signedAck}),/already_acknowledged/);
 }finally{f.close();}
});
test('proposal expiry, wrong domain, forgery and overpayment are rejected',async()=>{
 const f=fixture();try{
  const p=proposal(),signature=Buffer.from(proposalSigningBytes(p)).toString('hex');
  await assert.rejects(f.service.propose({actor:B,proposal:p,signature:'fake'}),/invalid_signature/);
  await assert.rejects(f.service.propose({actor:B,proposal:{...p,domain:'https://wrong.example.org'},signature}),/unauthorized_or_expired/);
  const bad={...p,installments:[{dueAt:1600,amountStroops:'100000001'}]};
  await assert.rejects(f.service.propose({actor:B,proposal:bad,signature:'fake'}),/overpayment/);
  const result=await f.service.propose({actor:B,proposal:p,signature});
  f.now(1150);
  const ack={domain:origin,network:'testnet',digest,proposalId:result.proposalId,sender:A,nonce:H(911),issuedAt:1000,expiresAt:1200};
  await assert.rejects(f.service.acknowledge({actor:A,ack,signature:Buffer.from(acknowledgementSigningBytes(ack)).toString('hex')}),/expired/);
  assert.equal(f.service.status({actor:A,proposalId:result.proposalId}).status,'expired');
 }finally{f.close();}
});

function createSigner(){
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const body=Buffer.concat([Buffer.from([48]),publicKey.export({format:'der',type:'spki'}).subarray(-32)]);
 let crc=0;
 for(const byte of body){crc^=byte<<8;for(let k=0;k<8;k++)crc=(crc&32768)?((crc<<1)^4129)&65535:(crc<<1)&65535;}
 const bytes=Buffer.concat([body,Buffer.from([crc&255,crc>>8])]);
 let bits=0,value=0,address='';const abc='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
 for(const byte of bytes){value=(value<<8)|byte;bits+=8;while(bits>=5){bits-=5;address+=abc[(value>>>bits)&31];}}
 if(bits)address+=abc[(value<<(5-bits))&31];
 return {address,privateKey};
}
function signSep53(message,privateKey){
 const digest=createHash('sha256').update(Buffer.concat([Buffer.from('Stellar Signed Message:\\n'),Buffer.from(message)])).digest();
 return sign(null,digest,privateKey).toString('base64');
}
test('real SEP-53 Ed25519 signatures authorize proposal and acknowledgement',async()=>{
 const sender=createSigner(),recipient=createSigner();
 const dir=mkdtempSync(join(tmpdir(),'repayment-crypto-')),store=new RecoveryStorage(join(dir,'db.sqlite'));
 try{
  const ref=H(1555),request={network:'testnet',transactionHash:H(400),operationIndex:0,originalSender:sender.address,recipient:recipient.address,
   requestedAmount:'10',expiresAt:5000};
  store.db.prepare('INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run(ref,'testnet',H(400),0,sender.address,recipient.address,H(999),JSON.stringify(request),'signature',5000);
  const s=new RepaymentProposalService(store.db,{origin,now:()=>1000});
  const p={...proposal(),digest:ref,sender:sender.address,recipient:recipient.address,nonce:H(1556)};
  await assert.rejects(s.propose({actor:recipient.address,proposal:p,signature:signSep53(proposalSigningBytes(p),sender.privateKey)}),/invalid_signature/);
  const proposed=await s.propose({actor:recipient.address,proposal:p,signature:signSep53(proposalSigningBytes(p),recipient.privateKey)});
  const ack={domain:origin,network:'testnet',digest:ref,proposalId:proposed.proposalId,sender:sender.address,
   nonce:H(1557),issuedAt:1000,expiresAt:1100};
  assert.equal((await s.acknowledge({actor:sender.address,ack,signature:signSep53(acknowledgementSigningBytes(ack),sender.privateKey)})).status,'acknowledged');
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});

test('signature-verification delays cannot commit an expired proposal or acknowledgement',async()=>{
 let f,phase='proposal';
 f=fixture({overrideVerify:async()=>{if(phase==='proposal')f.now(1150);return true;}});
 try{
  await assert.rejects(f.service.propose({actor:B,proposal:proposal(),signature:'mock'}),/expired/);
 }finally{f.close();}
 phase='propose';
 f=fixture({overrideVerify:async()=>{if(phase==='ack')f.now(1150);return true;}});
 try{
  const p=proposal();
  const made=await f.service.propose({actor:B,proposal:p,signature:'mock'});
  const ack={domain:origin,network:'testnet',digest,proposalId:made.proposalId,sender:A,nonce:H(999),
   issuedAt:1000,expiresAt:1200};
  phase='ack';
  await assert.rejects(f.service.acknowledge({actor:A,ack,signature:'mock'}),/expired/);
  assert.equal(f.service.status({actor:A,proposalId:made.proposalId}).status,'expired');
 }finally{f.close();}
});
