import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {generateKeyPairSync} from 'node:crypto';
import {StrKey} from '@stellar/stellar-sdk';
import {RecoveryStorage} from '../src/storage.mjs';
import {AbusePolicy} from '../src/abuse-policy.mjs';
import {PrivacyControls} from '../src/privacy-controls.mjs';
import {canonicalConsentSignatureMessage,canonicalRequestSignatureMessage,createDeveloperClient} from '../../../packages/developer-sdk/src/index.ts';
import {createWalletComponentModel,walletView} from '../../../packages/wallet-components/src/index.tsx';
const account=()=>StrKey.encodeEd25519PublicKey(generateKeyPairSync('ed25519').publicKey.export({format:'der',type:'spki'}).subarray(-32));
const sender=account(),recipient=account(),stranger=account(),hash=c=>c.repeat(64);
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'reclaim-71-75-')),path=join(dir,'db.sqlite');
 const db=new RecoveryStorage(path);
 const insert=({digest=hash('a'),senderId=sender,recipientId=recipient,amount='5'}={})=>{
  const request={version:1,domain:'http://127.0.0.1:8787',network:'testnet',transactionHash:digest,operationIndex:0,originalSender:senderId,recipient:recipientId,
   returnDestination:senderId,originalAmount:amount,requestedAmount:amount,asset:{type:'native'},nonce:digest,issuedAt:100,expiresAt:500};
  db.db.prepare(`INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at)
   VALUES(?,?,?,?,?,?,?,?,?,?)`).run(digest,'testnet',digest,0,senderId,recipientId,digest,JSON.stringify(request),'signature',500);
  return request;
 };
 return {db:db.db,insert,close:()=>{db.close();rmSync(dir,{recursive:true,force:true});}};
}
test('recipient abuse blocks are scoped, reports are neutral and never automatically accuse anyone',()=>{
 const f=fixture();try{
  f.insert();
  const policy=new AbusePolicy(f.db,{now:()=>123});
  assert.throws(()=>policy.report({actor:stranger,digest:hash('a'),reason:'suspicious'}),{code:'not_found'});
  const result=policy.report({actor:recipient,digest:hash('a'),reason:'suspicious'});
  assert.deepEqual(result,{recorded:true,reviewStatus:'unreviewed',enforcement:'none'});
  assert.equal(policy.report({actor:recipient,digest:hash('a'),reason:'suspicious'}).recorded,false);
  assert.equal(policy.setBlocked({actor:recipient,sender,blocked:true}).blocked,true);
  assert.equal(policy.isBlocked(recipient,sender),true);
  assert.equal(policy.isBlocked(stranger,sender),false);
  assert.equal(policy.filterInbox(recipient,[{canonical_json:JSON.stringify({originalSender:sender})}]).length,0);
  assert.equal(policy.setBlocked({actor:recipient,sender,blocked:false}).blocked,false);
 }finally{f.close();}
});
test('privacy deletion removes presentation-only state while retaining settlement identities',()=>{
 const f=fixture();try{
  f.insert();
  const policy=new AbusePolicy(f.db,{now:()=>123});
  const privacy=new PrivacyControls(f.db,{now:()=>200});
  policy.setBlocked({actor:recipient,sender,blocked:true});
  privacy.hideHistory({actor:recipient,hidden:true});
  f.db.prepare("INSERT INTO recovery_private_notes(network,account,digest,note,created_at) VALUES('testnet',?,?,?,?)")
   .run(recipient,hash('a'),'Private note',100);
  const deleted=privacy.erasePresentationData({actor:recipient});
  assert.equal(deleted.notes,1);assert.equal(deleted.blocks,1);
  assert.equal(privacy.view({actor:recipient}).hideHistory,false);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM recovery_requests').get().n,1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM recovery_private_notes').get().n,0);
 }finally{f.close();}
});
test('canonical developer signing helpers and account-bound transport',async()=>{
 const request={version:1,domain:'http://127.0.0.1:8787',network:'testnet',transactionHash:hash('a'),
  operationIndex:0,originalSender:sender,recipient,asset:{type:'native'},originalAmount:'5',requestedAmount:'4',
  returnDestination:sender,nonce:hash('b'),issuedAt:100,expiresAt:500};
 const text=new TextDecoder();
 assert.match(text.decode(canonicalRequestSignatureMessage(request)),/stellar-reclaim.recovery-request.v1/);
 assert.match(text.decode(canonicalConsentSignatureMessage({domain:request.domain,digest:hash('c'),decision:'accept',nonce:hash('d')})),/recipient-consent.v1/);
 let current=sender,network='testnet',calls=0;
 const wallet={account:sender,assertCurrent:async()=>({account:current,network}),signMessage:async()=> 'signature'};
 const client=createDeveloperClient({origin:request.domain,network:'testnet',wallet,transport:async()=>{calls++;return new Response(JSON.stringify({status:'ok'}),{headers:{'content-type':'application/json'}});}});
 assert.equal((await client.health()).status,'ok');
 current=stranger;await assert.rejects(()=>client.health(),/changed/);
 assert.equal(calls,1);
});
test('wallet model rejects public network and refresh races, without ever collecting secrets',async()=>{
 let state={account:sender,network:'testnet',connected:true},listener;
 const adapter={current:async()=>state,requestConnection:async()=>state,subscribe:fn=>{listener=fn;return ()=>{listener=null;}}};
 const model=createWalletComponentModel(adapter);
 await model.connect();assert.equal(model.getSnapshot().status,'ready');
 listener({account:sender,network:'public',connected:true});
 assert.equal(model.getSnapshot().canSign,false);
 assert.throws(()=>model.requireTestnet());
 listener({account:recipient,network:'testnet',connected:true});
 assert.equal(model.requireTestnet(),recipient);
 assert.equal(walletView({account:sender,network:'testnet',connected:false}).status,'disconnected');
 model.dispose();
});
