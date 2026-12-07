import test from 'node:test';
import assert from 'node:assert/strict';
import {ReclaimApi,requestMessage} from '../src/reclaim-v2-client.ts';
import {FreighterWallet,TESTNET_PASSPHRASE} from '../src/freighter-client.ts';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';

const keys=generateKeyPairSync('ed25519');
function address(publicKey){
 const b=[48,...publicKey.export({format:'der',type:'spki'}).subarray(-32)];
 let crc=0;for(const byte of b){crc^=byte<<8;for(let i=0;i<8;i++)crc=(crc&32768)?(((crc<<1)^4129)&65535):((crc<<1)&65535);}
 let bits=0,acc=0,result='';const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
 for(const byte of [...b,crc&255,crc>>8]){acc=(acc<<8)|byte;bits+=8;while(bits>=5){bits-=5;result+=alphabet[(acc>>>bits)&31];}}
 if(bits)result+=alphabet[(acc<<(5-bits))&31];return result;
}
const account=address(keys.publicKey),origin='http://127.0.0.1:4173';
const signature=(value)=>{
 const digest=createHash('sha256').update('Stellar Signed Message:\n').update(value).digest();
 return sign(null,digest,keys.privateKey).toString('base64');
};
const extension=()=>({
 isConnected:async()=>({isConnected:true}),
 requestAccess:async()=>({address:account}),
 getAddress:async()=>({address:account}),
 getNetwork:async()=>({network:'TESTNET',networkPassphrase:TESTNET_PASSPHRASE}),
 signMessage:async value=>({signedMessage:signature(value),signerAddress:account})
});
const loginChallenge=()=>{const now=Math.floor(Date.now()/1000);
 const challenge={version:1,domain:origin,network:'testnet',networkPassphrase:TESTNET_PASSPHRASE,
  account,nonce:'a'.repeat(64),issuedAt:now,expiresAt:now+180};
 return {challenge,message:'stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify(challenge)};
};
test('typed v2 challenge auth is in-memory and keeps exact bounded session lifetime',async()=>{
 const requests=[],credentials={token:'b'.repeat(64),tokenType:'Bearer',expiresIn:120,network:'testnet'};
 const transport=async(url,opts)=>{requests.push({url,opts});const path=new URL(url).pathname;
  if(path==='/v2/challenges')return Response.json(loginChallenge());
  if(path==='/v2/auth')return Response.json(credentials);
  if(path==='/v2/inbox')return Response.json({requests:[]});
  return Response.json({error:'not_found'},{status:404});
 };
 const wallet=await FreighterWallet.connect(extension()),api=new ReclaimApi(origin,wallet,transport);
 assert.equal(api.sessionExpiresAt,null);
 await api.authenticate();assert.ok(api.sessionExpiresAt>=Math.floor(Date.now()/1000)+115);
 await api.inbox();assert.equal(requests.filter(x=>x.url.endsWith('/v2/challenges')).length,1);
 assert.equal(requests.find(x=>x.url.endsWith('/v2/inbox')).opts.headers.authorization,'Bearer '+credentials.token);
 api.clear();assert.equal(api.sessionExpiresAt,null);
 await api.authenticate();assert.equal(requests.filter(x=>x.url.endsWith('/v2/challenges')).length,2);
});
test('401 clears token and redacts API-provided private error strings',async()=>{
 const stolen='secret-bearer-should-not-leak';
 let requests=0;
 const transport=async(url)=>{const path=new URL(url).pathname;
  if(path==='/v2/challenges')return Response.json(loginChallenge());
  if(path==='/v2/auth')return Response.json({token:'e'.repeat(64),tokenType:'Bearer',expiresIn:120,network:'testnet'});
  requests++;return Response.json({error:stolen},{status:401});
 };
 const wallet=await FreighterWallet.connect(extension()),api=new ReclaimApi(origin,wallet,transport);
 await api.authenticate();assert.ok(api.sessionExpiresAt);
 await assert.rejects(api.inbox(),e=>!String(e).includes(stolen)&&/401/.test(String(e)));
 assert.equal(api.sessionExpiresAt,null);assert.equal(requests,1);
});
test('reject HTML media, oversized body, malformed inbox records and untrusted origin',async()=>{
 const wallet=await FreighterWallet.connect(extension());
 assert.throws(()=>new ReclaimApi('http://evil.example',wallet),/origin/i);
 assert.throws(()=>requestMessage('http://evil.example',account,{source:account,amount:'2'},'1',1,'f'.repeat(64)),/origin/i);
 const scenarios=[
  ()=>new Response('<html>attack</html>',{headers:{'content-type':'text/html'}}),
  ()=>new Response('a'.repeat(65537),{headers:{'content-type':'application/json'}}),
  ()=>Response.json({requests:[{network:'testnet',digest:null}]}),
  ()=>Response.json({requests:[{network:'testnet',digest:'f'.repeat(64),transactionHash:null}]})
 ];
 for(const makeResponse of scenarios){
  const transport=async url=>new URL(url).pathname==='/v2/challenges'?Response.json(loginChallenge()):
    new URL(url).pathname==='/v2/auth'?Response.json({token:'f'.repeat(64),tokenType:'Bearer',expiresIn:120,network:'testnet'}):makeResponse();
  const api=new ReclaimApi(origin,wallet,transport);
  await assert.rejects(api.inbox());
 }
});
test('expired challenge and malformed authenticated response never publish a token',async()=>{
 const wallet=await FreighterWallet.connect(extension());
 for(const payload of [
  {...loginChallenge(),challenge:{...loginChallenge().challenge,expiresAt:1}},
  loginChallenge()
 ]){
  const transport=async url=>new URL(url).pathname==='/v2/challenges'?Response.json(payload):
    Response.json({token:'not-valid',tokenType:'Bearer',expiresIn:9999,network:'public'});
  const api=new ReclaimApi(origin,wallet,transport);
  await assert.rejects(api.authenticate());
  assert.equal(api.sessionExpiresAt,null);
 }
});
test('failed Freighter capabilities, signer cancellation, network mismatch and non-UTF8 input are rejected',async()=>{
 const absent=extension();delete absent.signMessage;
 await assert.rejects(FreighterWallet.connect(absent),e=>e.code==='unsupported');
 const wrong=extension();wrong.getNetwork=async()=>({network:'PUBLIC',networkPassphrase:TESTNET_PASSPHRASE});
 await assert.rejects(FreighterWallet.connect(wrong),e=>e.code==='wrong_network');
 const denied=extension();denied.signMessage=async()=>{throw Error('user cancelled');};
 const w=await FreighterWallet.connect(denied);
 await assert.rejects(w.sign(new TextEncoder().encode('hello')),e=>e.code==='cancelled'&&!String(e).includes('user cancelled'));
 const accepted=await FreighterWallet.connect(extension());
 await assert.rejects(accepted.sign(new Uint8Array([255])),e=>e.code==='invalid_response');
});
