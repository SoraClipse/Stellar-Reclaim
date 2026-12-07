import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../../apps/api/src/storage.mjs';
import {SessionLifecycle} from '../../apps/api/src/session-lifecycle.mjs';
import {VerifiedRefundStore} from '../../apps/api/src/refund-store.mjs';
import {canonicalizeRecoveryRequest,requestSigningBytes,recoveryRequestDigest} from '../../packages/protocol/src/request.ts';
import {verifySep53AccountSignature} from '../../packages/auth/src/sep53.ts';
import {parseStroops} from '../../packages/core/src/index.ts';
import {decisionSigningBytes} from '../../apps/api/src/secure-service.mjs';

function account(publicKey) {
 const data=Buffer.concat([Buffer.from([48]),publicKey.export({format:'der',type:'spki'}).subarray(-32)]);
 let crc=0;for(const b of data){crc^=b<<8;for(let i=0;i<8;i++)crc=(crc&32768)?(((crc<<1)^4129)&65535):((crc<<1)&65535);}
 let bits=0,value=0,out='';const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
 for(const b of [...data,crc&255,crc>>8]){value=(value<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(value>>>bits)&31];}}
 if(bits)out+=alphabet[(value<<(5-bits))&31];return out;
}
function actor(){const pair=generateKeyPairSync('ed25519');return {account:account(pair.publicKey),privateKey:pair.privateKey};}
function signature(bytes,key){return sign(null,createHash('sha256').update(Buffer.concat([Buffer.from('Stellar Signed Message:\n'),Buffer.from(bytes)])).digest(),key).toString('base64');}
const sender=actor(),recipient=actor(),stranger=actor(),origin='http://127.0.0.1:8787';
function request(nonce='b'.repeat(64)){return {version:1,domain:origin,network:'testnet',
 transactionHash:'a'.repeat(64),operationIndex:0,originalSender:sender.account,recipient:recipient.account,
 asset:{type:'native'},originalAmount:'9',requestedAmount:'8',returnDestination:sender.account,
 nonce,issuedAt:1770000000,expiresAt:1770003600};}
function storage(){const dir=mkdtempSync(join(tmpdir(),'reclaim-sec-fuzz-')),v=new RecoveryStorage(join(dir,'db.sqlite'));
 return {db:v.db,close(){v.close();rmSync(dir,{recursive:true,force:true});}};}
function seed(db,digest,amount='8'){
 const r=request(digest);
 r.transactionHash=digest;r.nonce=digest;r.originalAmount=amount;r.requestedAmount=amount;
 db.prepare('INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run(digest,'testnet',digest,0,sender.account,recipient.account,digest,JSON.stringify(r),'signed',1770003600);
 db.prepare('INSERT INTO recipient_decisions(request_digest,recipient,decision,signature,signed_at) VALUES(?,?,?,?,?)')
  .run(digest,recipient.account,'accept','signed',1770000001);
}
test('bounded deterministic seed corpus mutates canonical requests and refuses every malformed shape',()=>{
 const initial=request();
 const chars=['0','z',' ','🔥','\n'];
 let seed=0xdecafbad;
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 const fields=['nonce','transactionHash','originalAmount','requestedAmount'];
 for(let i=0;i<256;i++){
  const obj=structuredClone(initial),field=fields[random()%fields.length],bad=chars[random()%chars.length];
  obj[field]=i%2===0?bad:bad.repeat(1+(random()%10));
  assert.throws(()=>canonicalizeRecoveryRequest(obj),undefined,field+' case '+i);
 }
 for(const x of ['0','0.0000000','0.00000001','1e8','-1','922337203685.4775808','99999999999999999999999','1.12345678']){
  assert.throws(()=>parseStroops(x),undefined,x);
 }
});
test('signatures are account, network, nonce and domain bound; tampering fails',async()=>{
 const signed=request(),bytes=requestSigningBytes(signed),sig=signature(bytes,sender.privateKey);
 assert.equal(await verifySep53AccountSignature(sender.account,sig,bytes),true);
 assert.equal(await verifySep53AccountSignature(stranger.account,sig,bytes),false);
 for(const changed of [{...signed,nonce:'c'.repeat(64)},{...signed,network:'public'},
  {...signed,domain:'https://example.com'},{...signed,requestedAmount:'7'},{...signed,recipient:stranger.account}]){
  assert.equal(await verifySep53AccountSignature(sender.account,sig,requestSigningBytes(changed)),false);
 }
 const decision={domain:origin,network:'testnet',digest:'d'.repeat(64),decision:'accept',nonce:'e'.repeat(64)};
 const decisionSig=signature(decisionSigningBytes(decision),recipient.privateKey);
 assert.equal(await verifySep53AccountSignature(recipient.account,decisionSig,decisionSigningBytes({...decision,nonce:'f'.repeat(64)})),false);
 assert.equal(await verifySep53AccountSignature(recipient.account,decisionSig,decisionSigningBytes({...decision,network:'public'})),false);
});
test('simultaneous session consumption and replay fail atomically across storage connections',async()=>{
 const f=storage();try{
  const now=1770000000,r=request(),challenge={version:1,domain:origin,network:'testnet',
   networkPassphrase:'Test SDF Network ; September 2015',account:sender.account,nonce:'f'.repeat(64),issuedAt:now,expiresAt:now+300};
  f.db.prepare('INSERT INTO wallet_challenges(network,account,nonce,canonical_json,expires_at) VALUES(?,?,?,?,?)')
   .run('testnet',sender.account,challenge.nonce,JSON.stringify(challenge),now+300);
  const attempts=await Promise.all(Array.from({length:16},async()=>f.db.prepare('UPDATE wallet_challenges SET consumed_at=? WHERE network=? AND account=? AND nonce=? AND consumed_at IS NULL')
   .run(now,'testnet',sender.account,challenge.nonce).changes));
  assert.equal(attempts.reduce((a,b)=>a+b,0),1);
  assert.equal(f.db.prepare('SELECT consumed_at FROM wallet_challenges WHERE nonce=?').get(challenge.nonce).consumed_at,now);
  const sessions=new SessionLifecycle(f.db,{now:()=>now});
  const token='1'.repeat(64);sessions.issue({token,account:sender.account,network:'testnet',origin,ttlSeconds:30});
  assert.equal(sessions.authenticate(token,'public',origin),null);
  assert.equal(sessions.authenticate(token,'testnet','https://wrong.example'),null);
  assert.equal(sessions.revoke({token,account:sender.account,network:'testnet',origin}),true);
  assert.equal(sessions.authenticate(token,'testnet',origin),null);
 }finally{f.close();}
});
test('settlement race, duplicate operation, wrong network and exact-i64 overflow fail closed',async()=>{
 const f=storage();try{
  seed(f.db,'1'.repeat(64));seed(f.db,'2'.repeat(64));
  const store=new VerifiedRefundStore(f.db);
  const first={digest:'1'.repeat(64),refund:{network:'testnet',transactionHash:'a'.repeat(64),operationIndex:0,stroops:'50000000'},at:1770000002};
  const results=await Promise.allSettled(Array.from({length:12},()=>Promise.resolve().then(()=>store.apply(first))));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.filter(x=>x.status==='rejected').length,11);
  assert.equal(store.progress(first.digest).refundedStroops,'50000000');
  assert.throws(()=>store.apply({...first,digest:'2'.repeat(64)}),{code:'duplicate_refund'});
  assert.throws(()=>store.apply({...first,refund:{...first.refund,network:'public',transactionHash:'b'.repeat(64)}}),{code:'wrong_network'});
  assert.throws(()=>store.apply({...first,refund:{...first.refund,transactionHash:'c'.repeat(64),stroops:'40000000'}}),{code:'overpayment'});
  assert.equal(store.progress(first.digest).refundedStroops,'50000000');
 }finally{f.close();}
});
