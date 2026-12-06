import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign as nodeSign} from 'node:crypto';
import {FreighterWallet,verifyWalletSignature,decodeClassicAccount,TESTNET_PASSPHRASE,BrowserWalletError} from '../src/freighter-client.ts';
import {ReclaimApi,inspectTestnetPayment,requestMessage,exactAmount} from '../src/reclaim-v2-client.ts';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function encodeAccount(publicKey){
 const body=[48,...publicKey.export({format:'der',type:'spki'}).subarray(-32)];
 let crc=0;for(const b of body){crc^=b<<8;for(let n=0;n<8;n++){crc=(crc&0x8000)?(((crc<<1)^0x1021)&65535):((crc<<1)&65535);}}
 let bits=0,acc=0,out='';
 for(const b of [...body,crc&255,crc>>8]){acc=(acc<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(acc>>>bits)&31];}}
 if(bits)out+=alphabet[(acc<<(5-bits))&31];return out;
}
const sender=generateKeyPairSync('ed25519'),recipient=generateKeyPairSync('ed25519'),outsider=generateKeyPairSync('ed25519');
const senderAddress=encodeAccount(sender.publicKey),recipientAddress=encodeAccount(recipient.publicKey);
const bytes=s=>new TextEncoder().encode(s);
const signed=(message,key)=>{
 const digest=createHash('sha256').update('Stellar Signed Message:\n').update(message).digest();
 return nodeSign(null,digest,key.privateKey).toString('base64');
};
function freighter(account=senderAddress,key=sender){
 let network='TESTNET',passphrase=TESTNET_PASSPHRASE,active=account,signer=account,denied=false;
 const api={
   isConnected:async()=>({isConnected:true}),
   requestAccess:async()=>({address:active}),
   getAddress:async()=>({address:active}),
   getNetwork:async()=>({network,networkPassphrase:passphrase}),
   signMessage:async message=>denied?{signedMessage:null,signerAddress:'',error:{message:'cancelled'}}:
     {signedMessage:signed(bytes(message),key),signerAddress:signer}
 };
 return {api,switchNetwork:()=>{network='PUBLIC';passphrase='Public Global Stellar Network ; September 2015';},
   switchAccount:value=>{active=value;},switchSigner:value=>{signer=value;},deny:()=>{denied=true;}};
}
const tx='a'.repeat(64);
const payment={transactionHash:tx,operationIndex:0,source:senderAddress,destination:recipientAddress,
 amount:'4.2500001',asset:{type:'native'}};
function mockHorizon(source=payment){
 return async (url)=>{
   const path=new URL(url).pathname;
   const body=path==='/'?{network_passphrase:TESTNET_PASSPHRASE}:
     path==='/transactions/'+source.transactionHash?
       {hash:source.transactionHash,successful:true,ledger:123,operation_count:1}:
     path.includes('/operations')?{_embedded:{records:[{type:'payment',transaction_hash:source.transactionHash,
       transaction_successful:true,from:source.source,to:source.destination,amount:source.amount,asset_type:'native'}]}}:
       {error:'not_found'};
   return Response.json(body,{status:'error'in body?404:200});
 };
}
test('real Ed25519 SEP-53 verification validates signer and refuses forged signatures',async()=>{
 const f=freighter(),wallet=await FreighterWallet.connect(f.api);
 assert.equal(wallet.account,senderAddress);
 assert.equal(decodeClassicAccount(senderAddress).length,32);
 const payload=bytes('stellar-reclaim.wallet-ownership.v1\nTestnet');
 const signature=await wallet.sign(payload);
 assert.equal(await verifyWalletSignature(senderAddress,payload,signature),true);
 assert.equal(await verifyWalletSignature(senderAddress,bytes('altered'),signature),false);
 assert.equal(await verifyWalletSignature(recipientAddress,payload,signature),false);
 await assert.rejects(wallet.sign(payload,{aborted:true}),/cancel/i);
});
test('network change, signer substitution, account switch and wallet rejection fail closed',async()=>{
 const a=freighter(),wallet=await FreighterWallet.connect(a.api);
 a.switchNetwork();
 await assert.rejects(wallet.sign(bytes('a')),e=>e.code==='wrong_network');
 const b=freighter(),w2=await FreighterWallet.connect(b.api);
 b.switchAccount(recipientAddress);
 await assert.rejects(w2.sign(bytes('a')),e=>e.code==='wrong_account');
 const c=freighter(),w3=await FreighterWallet.connect(c.api);
 c.switchSigner(recipientAddress);
 await assert.rejects(w3.sign(bytes('a')),e=>e.code==='wrong_account');
 const d=freighter(),w4=await FreighterWallet.connect(d.api);
 d.deny();
 await assert.rejects(w4.sign(bytes('a')),e=>e.code==='cancelled');
 const e=freighter();e.switchNetwork();
 await assert.rejects(FreighterWallet.connect(e.api),e=>e.code==='wrong_network');
});
test('direct payment inspection verifies network, finality, classic identity, and exact amounts',async()=>{
 const found=await inspectTestnetPayment(tx,0,mockHorizon());
 assert.deepEqual(found,payment);
 assert.equal(exactAmount('4.2500000'),'4.25');
 assert.throws(()=>exactAmount('4.25000010'),/Invalid decimal amount/);
 await assert.rejects(inspectTestnetPayment(tx,-1,mockHorizon()));
 await assert.rejects(inspectTestnetPayment(tx,0,async()=>Response.json({network_passphrase:'Public Global Stellar Network ; September 2015'})));
 await assert.rejects(inspectTestnetPayment(tx,0,mockHorizon({...payment,amount:'0'})));
});
test('canonical request signing binds exact sender, network, payment and nonce',()=>{
 const payload=requestMessage('http://127.0.0.1:4173',senderAddress,payment,'2.5',1770000000,'b'.repeat(64));
 assert.equal(payload.request.network,'testnet');
 assert.equal(payload.request.recipient,recipientAddress);
 assert.equal(payload.request.requestedAmount,'2.5');
 assert.ok(new TextDecoder().decode(payload.bytes).includes(TESTNET_PASSPHRASE));
 assert.throws(()=>requestMessage('http://127.0.0.1:4173',recipientAddress,payment,'1',1770000000,'b'.repeat(64)),/sender/i);
 assert.throws(()=>requestMessage('http://127.0.0.1:4173',senderAddress,payment,'5',1770000000,'b'.repeat(64)),/exceeds/);
});
test('sender authenticated v2 challenge, signed request, inbox, consent and refund receipt contracts',async()=>{
 const origin='http://127.0.0.1:4173',now=Math.floor(Date.now()/1000);
 const challenge={version:1,domain:origin,network:'testnet',networkPassphrase:TESTNET_PASSPHRASE,
   account:senderAddress,nonce:'a'.repeat(64),issuedAt:now,expiresAt:now+180};
 const challengeMessage='stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify(challenge);
 const calls=[];
 const transport=async(url,init)=>{
   const path=new URL(url).pathname;calls.push({path,init});
   if(url.startsWith('https://horizon-testnet.stellar.org'))return mockHorizon()(url,init);
   if(path==='/v2/challenges')return Response.json({challenge,message:challengeMessage});
   if(path==='/v2/auth')return Response.json({token:'f'.repeat(64),tokenType:'Bearer',expiresIn:900,network:'testnet'});
   if(path==='/v2/requests'){
     const body=JSON.parse(init.body);
     assert.equal(body.request.network,'testnet');
     assert.equal(body.request.originalSender,senderAddress);
     assert.ok(await verifyWalletSignature(senderAddress,
       bytes('stellar-reclaim.recovery-request.v1\n'+TESTNET_PASSPHRASE+'\n'+JSON.stringify(body.request)),body.signature));
     return Response.json({digest:'c'.repeat(64),status:'requested',refundVerified:false},{status:201});
   }
   if(path==='/v2/inbox')return Response.json({requests:[{digest:'c'.repeat(64),network:'testnet',
     transactionHash:tx,operationIndex:0,requestedAmount:'2',asset:{type:'native'},
     status:'requested',expiresAt:now+180}]});
   if(path==='/v2/decisions')return Response.json({digest:'c'.repeat(64),status:'accept',refundVerified:false,requiresSeparatePayment:true});
   if(path==='/v2/refunds')return Response.json({digest:'c'.repeat(64),refundVerified:true});
   if(path.startsWith('/v2/receipts/'))return Response.json({digest:'c'.repeat(64),refundVerified:true});
   throw Error('unexpected '+path);
 };
 const f=freighter(),wallet=await FreighterWallet.connect(f.api);
 const senderApi=new ReclaimApi(origin,wallet,transport);
 assert.equal(await senderApi.request(payment,'2'), 'c'.repeat(64));
 const list=await senderApi.inbox();
 assert.equal(list.length,1);
 assert.equal(list[0].requestedAmount,'2');
 assert.ok(calls.some(c=>c.path==='/v2/requests'&&c.init.headers.authorization==='Bearer '+'f'.repeat(64)));
 assert.equal((await senderApi.refund('c'.repeat(64),'d'.repeat(64),0)).refundVerified,true);
 assert.equal((await senderApi.receipt('c'.repeat(64))).refundVerified,true);
 const recv=freighter(recipientAddress,recipient),recvWallet=await FreighterWallet.connect(recv.api);
 const recipientChallenge={...challenge,account:recipientAddress};
 const recipientTransport=async(url,init)=>{
   const path=new URL(url).pathname;
   if(url.startsWith('https://horizon-testnet.stellar.org'))return mockHorizon()(url,init);
   if(path==='/v2/challenges')return Response.json({challenge:recipientChallenge,message:'stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify(recipientChallenge)});
   if(path==='/v2/auth')return Response.json({token:'f'.repeat(64),tokenType:'Bearer',expiresIn:900,network:'testnet'});
   if(path==='/v2/decisions'){
     const b=JSON.parse(init.body);assert.equal(b.decision,'accept');
     return Response.json({digest:b.digest,status:'accept',requiresSeparatePayment:true,refundVerified:false});
   }
   throw Error('unexpected recipient '+path);
 };
 const recvApi=new ReclaimApi(origin,recvWallet,recipientTransport);
 await recvApi.decide(list[0],'accept');
 assert.ok(calls.every(x=>!JSON.stringify(x).includes('seed phrase')));
});
test('cross-wallet consent is rejected before signing; malicious challenge is rejected',async()=>{
 const origin='http://127.0.0.1:4173',now=Math.floor(Date.now()/1000);
 const attacker=freighter(),wallet=await FreighterWallet.connect(attacker.api);
 const wrong={digest:'c'.repeat(64),network:'testnet',transactionHash:tx,operationIndex:0,
   requestedAmount:'1',asset:{type:'native'},status:'requested',expiresAt:now+180};
 let signed=0;
 attacker.api.signMessage=async()=>{signed++;return {signedMessage:'',signerAddress:senderAddress};};
 const fake=async url=>{
   if(new URL(url).pathname==='/v2/challenges'){
     const challenge={version:1,domain:origin,network:'public',networkPassphrase:TESTNET_PASSPHRASE,
       account:senderAddress,nonce:'a'.repeat(64),issuedAt:now,expiresAt:now+180};
     return Response.json({challenge,message:'not trusted'});
   }
   return Response.json({error:'not_found'},{status:404});
 };
 const client=new ReclaimApi(origin,wallet,fake);
 await assert.rejects(client.decide(wrong,'accept'),/challenge/i);
 assert.equal(signed,0);
});
