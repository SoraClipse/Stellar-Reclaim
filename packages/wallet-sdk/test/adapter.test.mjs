import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {createWalletSdk,sampleWalletAdapter,requireWalletSdkVersion,WalletSdkError} from '../src/index.ts';
import {PASSPHRASE} from '../../core/src/index.ts';

function account(publicKey){
 const data=Buffer.concat([Buffer.from([48]),publicKey.export({format:'der',type:'spki'}).subarray(-32)]);
 let crc=0;for(const b of data){crc^=b<<8;for(let i=0;i<8;i++){crc=(crc&32768)?(((crc<<1)^4129)&65535):((crc<<1)&65535);}}
 let bits=0,n=0,s='';for(const b of [...data,crc&255,crc>>8]){n=(n<<8)|b;bits+=8;while(bits>=5){bits-=5;s+='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[(n>>>bits)&31];}}if(bits)s+='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[(n<<(5-bits))&31];return s;
}
const keypair=generateKeyPairSync('ed25519'),who=account(keypair.publicKey);
const origin='http://127.0.0.1:8787',digest='a'.repeat(64);
const request={digest,network:'testnet',transactionHash:'b'.repeat(64),operationIndex:0,requestedAmount:'4',asset:{type:'native'},status:'requested',expiresAt:1770001000};
const challenge={version:1,domain:origin,network:'testnet',networkPassphrase:PASSPHRASE.testnet,account:who,nonce:'c'.repeat(64),issuedAt:1770000000,expiresAt:1770000300};
const message='stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify(challenge);
const signature=bytes=>{
 const hash=createHash('sha256').update(Buffer.concat([Buffer.from('Stellar Signed Message:\n'),Buffer.from(bytes)])).digest();
 return sign(null,hash,keypair.privateKey).toString('base64');
};
function fixture(config={}){
 let decisions=0,auths=0;
 const logs=[];
 const fetcher=async (url,init)=>{
  logs.push({url,init});const path=new URL(url).pathname;
  if(config.failPath===path)return new Response(JSON.stringify({error:'denied'}),{status:config.failStatus??409,headers:{'content-type':'application/json'}});
  let body;
  if(path==='/v2/challenges')body={challenge:{...challenge,...config.challenge},message:config.message??message};
  else if(path==='/v2/auth'){auths++;body={token:'d'.repeat(64),tokenType:'Bearer',expiresIn:900,network:'testnet'};}
  else if(path==='/v2/inbox')body={requests:config.inbox??[request]};
  else if(path==='/v2/decisions'){decisions++;body={digest,status:'accept',requiresSeparatePayment:true,refundVerified:false};}
  else throw Error('Unknown test endpoint');
  return new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json'}});
 };
 const sdk=createWalletSdk({origin,network:'testnet',wallet:sampleWalletAdapter(who,async b=>signature(b)),now:()=>1770000010,fetch:fetcher});
 return {sdk,logs,get decisions(){return decisions;},get auths(){return auths;}};
}
test('version check and typed protocol failures',()=>{
 assert.doesNotThrow(()=>requireWalletSdkVersion(1));
 assert.throws(()=>requireWalletSdkVersion(2),e=>e instanceof WalletSdkError&&e.code==='incompatible_version');
 assert.throws(()=>createWalletSdk({origin,network:'public',wallet:sampleWalletAdapter(who,signature)}),/Testnet/);
});
test('adapter authenticates, lists inbox summaries, and acknowledges independently signed consent',async()=>{
 const f=fixture();
 const inbox=await f.sdk.inbox();
 assert.equal(inbox.length,1);assert.equal(inbox[0].digest,digest);
 const result=await f.sdk.decide(inbox[0],'accept');
 assert.deepEqual(result,{digest,status:'accept',requiresSeparatePayment:true,refundVerified:false});
 assert.equal(f.auths,1);assert.equal(f.decisions,1);
 assert.equal(f.logs.some(x=>x.url.endsWith('/v2/decisions')&&x.init.headers.authorization==='Bearer '+'d'.repeat(64)),true);
 await assert.rejects(()=>f.sdk.decide(inbox[0],'accept'),e=>e.code==='replayed');
});
test('cancellation prevents signing or submission',async()=>{
 let signed=0;
 const ctrl=new AbortController();ctrl.abort();
 const f=fixture();
 await assert.rejects(()=>f.sdk.inbox(ctrl.signal),e=>e.code==='cancelled');
 assert.equal(f.logs.length,0);
 const wallet=sampleWalletAdapter(who,async()=>{signed++;return 'x';});
 const sdk=createWalletSdk({origin,network:'testnet',wallet,fetch:async()=>{throw Error('offline');},now:()=>1770000010});
 await assert.rejects(()=>sdk.inbox(),e=>e.code==='network_error');
 assert.equal(signed,0);
});
test('replay and invalid network or version responses fail closed',async()=>{
 const f=fixture({inbox:[request,{...request}]});
 await assert.rejects(()=>f.sdk.inbox(),e=>e.code==='invalid_response');
 const g=fixture({challenge:{version:2}});
 await assert.rejects(()=>g.sdk.inbox(),e=>e.code==='incompatible_version');
 const h=fixture({inbox:[{...request,network:'public'}]});
 await assert.rejects(()=>h.sdk.inbox(),e=>e.code==='invalid_response');
 const j=fixture({failPath:'/v2/decisions',failStatus:409});
 const pending=(await j.sdk.inbox())[0];
 await assert.rejects(()=>j.sdk.decide(pending,'accept'),e=>e.code==='replayed'&&e.status===409);
});
