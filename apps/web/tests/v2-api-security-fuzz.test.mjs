import test from 'node:test';
import assert from 'node:assert/strict';
import {ReclaimApi,exactAmount,requestMessage} from '../src/reclaim-v2-client.ts';
import {FreighterWallet,TESTNET_PASSPHRASE} from '../src/freighter-client.ts';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
const key=generateKeyPairSync('ed25519');const abc='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function account(){
 const b=[48,...key.publicKey.export({format:'der',type:'spki'}).subarray(-32)];
 let crc=0;for(const x of b){crc^=x<<8;for(let i=0;i<8;i++)crc=(crc&32768)?(((crc<<1)^4129)&65535):((crc<<1)&65535);}
 let acc=0,bits=0,s='';for(const x of [...b,crc&255,crc>>8]){acc=(acc<<8)|x;bits+=8;while(bits>=5){bits-=5;s+=abc[(acc>>>bits)&31];}}
 if(bits)s+=abc[(acc<<(5-bits))&31];return s;
}
const address=account(),origin='http://localhost:4173';
const walletApi={
 isConnected:async()=>({isConnected:true}),requestAccess:async()=>({address}),
 getAddress:async()=>({address}),getNetwork:async()=>({network:'TESTNET',networkPassphrase:TESTNET_PASSPHRASE}),
 signMessage:async(message)=>{const digest=createHash('sha256').update('Stellar Signed Message:\n').update(message).digest();
  return {signedMessage:sign(null,digest,key.privateKey).toString('base64'),signerAddress:address};}
};
const valid={transactionHash:'c'.repeat(64),operationIndex:0,source:address,destination:address,amount:'3',asset:{type:'native'}};
test('bounded deterministic malformed amount and origin fuzz corpus fails closed',()=>{
 const cases=['',' ','-1','+1','1e2','NaN','Infinity','0','0.0000000','1.12345678','1.','1.2.3','0001','9999999999999','<script>','1'.repeat(8192)];
 for(const value of cases)assert.throws(()=>exactAmount(value),undefined,value.slice(0,20));
 for(const value of ['http://evil.invalid','https://good.invalid:443/path','https://good.invalid?access=1','ftp://localhost','http://127.0.0.2:4173']){
  assert.throws(()=>requestMessage(value,address,valid,'1',1770000000,'a'.repeat(64)),undefined,value);
 }
 assert.doesNotThrow(()=>requestMessage(origin,address,valid,'1',1770000000,'a'.repeat(64)));
});
test('bounded malicious v2 JSON response corpus cannot leak or bypass authenticated session',async()=>{
 const wallet=await FreighterWallet.connect(walletApi),bad=['null','[]','"string"','{"requests":{}}',
 '{"requests":[{"digest":null}]}','{"requests":['+'null,'.repeat(100)+'null]}',
 '{"requests":[]}'.repeat(3000)];
 const now=Math.floor(Date.now()/1000);
 const challenge={version:1,domain:origin,network:'testnet',networkPassphrase:TESTNET_PASSPHRASE,
 account:address,nonce:'a'.repeat(64),issuedAt:now,expiresAt:now+200};
 for(const raw of bad){
  const transport=async url=>{const path=new URL(url).pathname;
   if(path==='/v2/challenges')return Response.json({challenge,message:'stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify(challenge)});
   if(path==='/v2/auth')return Response.json({token:'f'.repeat(64),tokenType:'Bearer',expiresIn:200,network:'testnet'});
   return new Response(raw,{headers:{'content-type':'application/json'}});
  };
  const api=new ReclaimApi(origin,wallet,transport);
  await assert.rejects(api.inbox(),undefined,raw.slice(0,30));
 }
});
