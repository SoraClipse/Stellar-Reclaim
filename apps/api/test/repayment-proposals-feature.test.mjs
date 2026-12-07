import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {RecoveryStorage} from '../src/storage.mjs';
import {RepaymentProposalService,proposalSigningBytes,acknowledgementSigningBytes} from '../src/repayment-proposals.mjs';
const H=n=>n.toString(16).padStart(64,'0');
const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
const origin='https://reclaim.example.org',digest=H(77);
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'proposal57-')),st=new RecoveryStorage(join(dir,'database.sqlite'));
 const request={network:'testnet',transactionHash:H(500),operationIndex:0,originalSender:A,recipient:B,
   returnDestination:A,originalAmount:'10',requestedAmount:'10',asset:{type:'native'},expiresAt:5000};
 st.db.prepare('INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run(digest,'testnet',H(500),0,A,B,H(2),JSON.stringify(request),'signature',5000);
 let now=1000,verify=async(account,sig,bytes)=>sig===Buffer.from(bytes).toString('hex')&&[A,B].includes(account);
 const service=new RepaymentProposalService(st.db,{origin,now:()=>now,verify});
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
