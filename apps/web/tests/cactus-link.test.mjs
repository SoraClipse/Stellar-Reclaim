import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign as signEd25519} from 'node:crypto';
import {CactusLinkWallet,supportsCactusLink} from '../src/cactus-link-client.ts';
import {TESTNET_PASSPHRASE} from '../src/freighter-client.ts';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function account(key){
  const body=[48,...key.export({format:'der',type:'spki'}).subarray(-32)];
  let crc=0;for(const byte of body){crc^=byte<<8;for(let i=0;i<8;i++)crc=(crc&32768)?(((crc<<1)^4129)&65535):((crc<<1)&65535);}
  let bits=0,n=0,out='';for(const b of [...body,crc&255,crc>>8]){n=(n<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(n>>>bits)&31];}}
  if(bits)out+=alphabet[(n<<(5-bits))&31];return out;
}
const keys=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519'),address=account(keys.publicKey),outsider=account(other.publicKey);
const data=new TextEncoder().encode('stellar-reclaim.wallet-ownership.v1\nTestnet');
function fixture(){
  let network='TESTNET',passphrase=TESTNET_PASSPHRASE,current=address,signer=address;
  let signerKeys=keys,denied=false,signatures=0;
  const provider={
    getAddress:async()=>({publicKey:current}),
    getNetwork:async()=>({network,networkPassphrase:passphrase}),
    signMessage:async ({message,opts})=>{
      signatures++;assert.equal(opts.address,address);assert.equal(opts.networkPassphrase,TESTNET_PASSPHRASE);
      if(denied)throw Error('Wallet declined');
      const digest=createHash('sha256').update('Stellar Signed Message:\n').update(message).digest();
      return {signedMessage:signEd25519(null,digest,signerKeys.privateKey).toString('base64'),signerAddress:signer};
    }
  };
  return {provider,network:()=>{network='PUBLIC';passphrase='Public Global Stellar Network ; September 2015';},
    switchAccount:()=>{current=outsider;},switchSigner:()=>{signer=outsider;},
    forge:()=>{signerKeys=other;},deny:()=>{denied=true;},get count(){return signatures;}};
}
test('Cactus Link published message-signing port supports independently verified SEP-53 signatures',async()=>{
  const f=fixture();
  assert.equal(supportsCactusLink(f.provider),true);
  const wallet=await CactusLinkWallet.connect(f.provider);
  assert.equal(wallet.account,address);
  const signed=await wallet.sign(data);
  assert.match(signed,/^[A-Za-z0-9+/]{86}==$/);
  assert.equal(f.count,1);
});
test('missing signing method, wrong network and changed account fail closed',async()=>{
  assert.equal(supportsCactusLink({getAddress(){},getNetwork(){}}),false);
  await assert.rejects(CactusLinkWallet.connect({getAddress(){},getNetwork(){}}),e=>e.code==='unsupported');
  const f=fixture();f.network();await assert.rejects(CactusLinkWallet.connect(f.provider),e=>e.code==='wrong_network');
  const g=fixture(),wallet=await CactusLinkWallet.connect(g.provider);g.switchAccount();
  await assert.rejects(wallet.sign(data),e=>e.code==='wrong_account');assert.equal(g.count,0);
});
test('wrong signer, forged message, rejected signature and abort all fail closed',async()=>{
  const f=fixture(),wallet=await CactusLinkWallet.connect(f.provider);
  f.switchSigner();await assert.rejects(wallet.sign(data),e=>e.code==='wrong_account');
  const g=fixture(),second=await CactusLinkWallet.connect(g.provider);
  g.forge();await assert.rejects(second.sign(data),e=>e.code==='invalid_signature');
  const h=fixture(),third=await CactusLinkWallet.connect(h.provider);
  h.deny();await assert.rejects(third.sign(data));
  const i=fixture(),fourth=await CactusLinkWallet.connect(i.provider);
  await assert.rejects(fourth.sign(data,{aborted:true}),e=>e.code==='cancelled');assert.equal(i.count,0);
});
