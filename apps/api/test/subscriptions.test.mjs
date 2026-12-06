import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {NotificationSubscriptions,NotificationError,subscriptionSigningBytes} from '../src/notifications/subscriptions.ts';
import {createSecureService} from '../src/secure-service.mjs';
import {requestSigningBytes} from '../../../packages/protocol/src/request.ts';

function accountFromKey(publicKey){
 const publicBytes=publicKey.export({format:'der',type:'spki'}).subarray(-32),data=Buffer.concat([Buffer.from([48]),publicBytes]);
 let crc=0;for(const b of data){crc^=b<<8;for(let i=0;i<8;i++)crc=crc&32768?((crc<<1)^0x1021)&65535:(crc<<1)&65535;}
 let bits=0,buffer=0,out='';const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
 for(const b of Buffer.concat([data,Buffer.from([crc&255,crc>>8])])){buffer=(buffer<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(buffer>>>bits)&31];}}
 if(bits>0)out+=alphabet[(buffer<<(5-bits))&31];
 return out;
}
const actor=()=>{const {publicKey,privateKey}=generateKeyPairSync('ed25519');return {account:accountFromKey(publicKey),privateKey};};
const signSep=(message,key)=>{
 const digest=createHash('sha256').update(Buffer.concat([Buffer.from('Stellar Signed Message:\n'),Buffer.from(message)])).digest();
 return sign(null,digest,key).toString('base64');
};
const recipient=actor(),sender=actor(),outsider=actor(),domain='http://127.0.0.1:8787',hash='a'.repeat(64),now=1800000000;
let nonceId=0;
function intent(account,action='subscribe',issuedAt=now){
 return {version:1,domain,network:'testnet',account,action,nonce:(++nonceId).toString(16).padStart(64,'0'),issuedAt,expiresAt:issuedAt+180};
}
const signed=(who,action='subscribe',issuedAt=now)=>{
 const proof=intent(who.account,action,issuedAt);
 return {proof,signature:signSep(subscriptionSigningBytes(proof),who.privateKey)};
};
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'sr-notify-')),file=join(dir,'test.sqlite');
 const storage=new DatabaseSync(file);
 const notifications=new NotificationSubscriptions(storage,domain,'testnet');
 return {notifications,storage,file,cleanup:()=>{storage.close();rmSync(dir,{recursive:true,force:true});}};
}
const isCode=code=>error=>error instanceof NotificationError&&error.code===code;
test('recipient proves opt-in via SEP-53; forged proof, wrong account, expired proof and replay are rejected',async()=>{
 const f=fixture();
 try{
  const valid=signed(recipient);
  await assert.rejects(f.notifications.change({account:recipient.account,proof:valid.proof,
   signature:signSep(subscriptionSigningBytes(valid.proof),outsider.privateKey),now}),isCode('invalid_proof'));
  await assert.rejects(f.notifications.change({account:outsider.account,...valid,now}),isCode('invalid_proof'));
  await assert.rejects(f.notifications.change({account:recipient.account,...valid,now:now+180}),isCode('invalid_proof'));
  assert.deepEqual(await f.notifications.change({account:recipient.account,...valid,now}),{subscribed:true});
  await assert.rejects(f.notifications.change({account:recipient.account,...valid,now}),isCode('replayed'));
  assert.deepEqual(f.notifications.status(recipient.account),{subscribed:true});
 }finally{f.cleanup();}
});

test('no unsolicited notifications, no backfill, and repeated event enqueues are deduplicated',async()=>{
 const f=fixture();
 try{
  const event={recipient:recipient.account,digest:'a'.repeat(64),now};
  assert.equal(f.notifications.enqueue(event),false,'never notify without opt-in');
  assert.deepEqual(f.notifications.poll(recipient.account,now),{notifications:[]});
  const optIn=signed(recipient);
  await f.notifications.change({account:recipient.account,...optIn,now});
  assert.equal(f.notifications.enqueue(event),true);
  assert.equal(f.notifications.enqueue(event),false,'same event once even under repeated attempts');
  assert.deepEqual(f.notifications.poll(outsider.account,now),{notifications:[]});
  const delivery=f.notifications.poll(recipient.account,now).notifications;
  assert.equal(delivery.length,1);
  assert.deepEqual(Object.keys(delivery[0]).sort(),['createdAt','id','kind','receiptToken'].sort());
  assert.equal(delivery[0].kind,'recovery_request');
  assert.doesNotMatch(JSON.stringify(delivery),new RegExp(recipient.account+'|'+sender.account+'|'+event.digest));
 }finally{f.cleanup();}
});

test('bounded retry caps, backoff and acknowledgement token prevent replay',async()=>{
 const f=fixture();
 try{
  await f.notifications.change({account:recipient.account,...signed(recipient),now});
  f.notifications.enqueue({recipient:recipient.account,digest:'b'.repeat(64),now});
  const first=f.notifications.poll(recipient.account,now).notifications[0];
  assert.ok(first);
  assert.deepEqual(f.notifications.poll(recipient.account,now+59),{notifications:[]});
  const second=f.notifications.poll(recipient.account,now+60).notifications[0];
  assert.equal(second.id,first.id);
  await assert.rejects(Promise.resolve().then(()=>f.notifications.acknowledge({account:recipient.account,id:first.id,receiptToken:first.receiptToken})),isCode('invalid_receipt'));
  assert.deepEqual(f.notifications.poll(recipient.account,now+299),{notifications:[]});
  const third=f.notifications.poll(recipient.account,now+300).notifications[0];
  assert.equal(third.id,first.id);
  assert.deepEqual(f.notifications.poll(recipient.account,now+90000),{notifications:[]},'hard cap after three attempts');
  assert.deepEqual(f.notifications.acknowledge({account:recipient.account,id:third.id,receiptToken:third.receiptToken}),{acknowledged:true});
  assert.throws(()=>f.notifications.acknowledge({account:recipient.account,id:third.id,receiptToken:third.receiptToken}),isCode('invalid_receipt'));
 }finally{f.cleanup();}
});

test('unsubscribe immediately purges queued deliveries; resubscribe does not revive prior events',async()=>{
 const f=fixture();
 try{
  await f.notifications.change({account:recipient.account,...signed(recipient),now});
  f.notifications.enqueue({recipient:recipient.account,digest:'c'.repeat(64),now});
  const first=f.notifications.poll(recipient.account,now).notifications[0];
  await f.notifications.change({account:recipient.account,...signed(recipient,'unsubscribe'),now});
  assert.deepEqual(f.notifications.status(recipient.account),{subscribed:false});
  assert.deepEqual(f.notifications.poll(recipient.account,now+1000),{notifications:[]});
  assert.throws(()=>f.notifications.acknowledge({account:recipient.account,id:first.id,receiptToken:first.receiptToken}),isCode('not_subscribed'));
  await f.notifications.change({account:recipient.account,...signed(recipient),now});
  assert.deepEqual(f.notifications.poll(recipient.account,now+1000),{notifications:[]});
  assert.equal(f.notifications.enqueue({recipient:recipient.account,digest:'c'.repeat(64),now:now+1000}),true);
 }finally{f.cleanup();}
});

test('subscription state, dedup and pending deliveries persist across SQLite reopen',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'sr-notify-reopen-')),path=join(dir,'file.sqlite');
 try{
  let db=new DatabaseSync(path),n=new NotificationSubscriptions(db,domain,'testnet');
  await n.change({account:recipient.account,...signed(recipient),now});
  assert.equal(n.enqueue({recipient:recipient.account,digest:'d'.repeat(64),now}),true);db.close();
  db=new DatabaseSync(path);n=new NotificationSubscriptions(db,domain,'testnet');
  assert.equal(n.status(recipient.account).subscribed,true);
  assert.equal(n.enqueue({recipient:recipient.account,digest:'d'.repeat(64),now}),false);
  assert.equal(n.poll(recipient.account,now).notifications.length,1);
  db.close();
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('signed intent rejects unknown fields, altered domain, cross-network and invalid account',async()=>{
 const f=fixture();
 try{
  const a=signed(recipient);
  for(const proof of [{...a.proof,network:'public'},{...a.proof,domain:'https://evil.example'},
   {...a.proof,account:outsider.account},{...a.proof,nonce:'bad'},{...a.proof,extra:'address@example.com'}]){
   await assert.rejects(f.notifications.change({account:recipient.account,proof,signature:a.signature,now}),isCode('invalid_proof'));
  }
 }finally{f.cleanup();}
});

async function http(service,method,path,body,token){
 const response=await service.handle(new Request(domain+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})}));
 return {status:response.status,body:await response.json()};
}
async function login(service,person){
 const issued=await http(service,'POST','/v2/challenges',{network:'testnet',account:person.account});
 assert.equal(issued.status,200,JSON.stringify(issued.body));
 const signature=signSep(Buffer.from(issued.body.message),person.privateKey);
 const authenticated=await http(service,'POST','/v2/auth',{challenge:issued.body.challenge,signature});
 assert.equal(authenticated.status,200,JSON.stringify(authenticated.body));
 return authenticated.body.token;
}
test('secure API validates wallet session, publishes only redacted opt-in notifications and honors opt-out',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'sr-notify-api-'));const path=join(dir,'service.sqlite');
 const original={network:'testnet',transaction:{hash,successful:true,ledger:10,operation_count:1,source_account:sender.account},
  operations:[{type:'payment',transaction_hash:hash,transaction_successful:true,from:sender.account,to:recipient.account,amount:'10',asset_type:'native'}]};
 const create=()=>createSecureService({dbPath:path,origin:domain,now:()=>now,ledgerFactory:()=>({lookup:async h=>{assert.equal(h,hash);return original;}})});
 let service=create();
 try{
  const from=await login(service,sender),to=await login(service,recipient),stranger=await login(service,outsider);
  assert.equal((await http(service,'POST','/v2/notifications/subscription',signed(recipient),stranger)).status,401);
  assert.equal((await http(service,'POST','/v2/notifications/subscription',signed(recipient))).status,401);
  assert.equal((await http(service,'POST','/v2/notifications/subscription',signed(recipient),to)).status,200);
  assert.deepEqual((await http(service,'GET','/v2/notifications/subscription',null,to)).body,{subscribed:true});
  const request={version:1,domain,network:'testnet',transactionHash:hash,operationIndex:0,
   originalSender:sender.account,recipient:recipient.account,asset:{type:'native'},originalAmount:'10',
   requestedAmount:'4',returnDestination:sender.account,nonce:'e'.repeat(64),issuedAt:now,expiresAt:now+3600};
  const signature=signSep(requestSigningBytes(request),sender.privateKey);
  const created=await http(service,'POST','/v2/requests',{request,signature},from);
  assert.equal(created.status,201,JSON.stringify(created.body));
  assert.equal((await http(service,'POST','/v2/requests',{request,signature},from)).status,409);
  const noAccess=await http(service,'GET','/v2/notifications',null,stranger);
  assert.deepEqual(noAccess.body,{notifications:[]});
  const notifications=await http(service,'GET','/v2/notifications',null,to);
  assert.equal(notifications.status,200,JSON.stringify(notifications.body));
  assert.equal(notifications.body.notifications.length,1);
  const delivery=notifications.body.notifications[0];
  assert.deepEqual(Object.keys(delivery).sort(),['createdAt','id','kind','receiptToken'].sort());
  assert.doesNotMatch(JSON.stringify(notifications.body),new RegExp(sender.account+'|'+recipient.account+'|'+created.body.digest+'|'+hash));
  assert.equal((await http(service,'POST','/v2/notifications/ack',{id:delivery.id,receiptToken:'f'.repeat(64)},to)).status,409);
  assert.equal((await http(service,'POST','/v2/notifications/ack',{id:delivery.id,receiptToken:delivery.receiptToken},stranger)).status,403===200?200:409);
  assert.equal((await http(service,'POST','/v2/notifications/ack',{id:delivery.id,receiptToken:delivery.receiptToken},to)).status,200);
  assert.deepEqual((await http(service,'GET','/v2/notifications',null,to)).body,{notifications:[]});
  service.close();service=create();
  assert.deepEqual((await http(service,'GET','/v2/notifications/subscription',null,to)).body,{subscribed:true});
  assert.equal((await http(service,'POST','/v2/notifications/subscription',signed(recipient,'unsubscribe'),to)).status,200);
  assert.deepEqual((await http(service,'GET','/v2/notifications/subscription',null,to)).body,{subscribed:false});
  assert.deepEqual((await http(service,'GET','/v2/notifications',null,to)).body,{notifications:[]});
 }finally{service.close();rmSync(dir,{recursive:true,force:true});}
});
