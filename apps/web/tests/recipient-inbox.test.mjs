import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RecipientInbox, consentBytes} from '../src/recipient-inbox.ts';
const domain = 'https://example.test', digest = 'a'.repeat(64), nonce = 'b'.repeat(64);
function fixture() {
  let session = {account:'G'+'A'.repeat(55), network:'testnet', token:'c'.repeat(64), expiresAt:100};
  const calls = [], signatures = [];
  const item = {digest, network:'testnet', transactionHash:'d'.repeat(64), operationIndex:0,
    requestedAmount:'1.0000001', asset:{type:'native'}, status:'requested', expiresAt:90};
  const ports = {session:()=>session, now:()=>10, nonce:()=>nonce,
    sign:async (account,bytes)=>{signatures.push({account,bytes}); return 'e'.repeat(128);},
    fetch:async (url,init)=>{
      calls.push({url,init});
      if(init.headers.Authorization !== 'Bearer '+'c'.repeat(64)) return new Response(null,{status:401});
      if(url.endsWith('/inbox')) return Response.json({requests:[item]});
      const body=JSON.parse(init.body);
      return Response.json({digest:body.digest,status:body.decision,requiresSeparatePayment:true,refundVerified:false});
    }};
  return {ports,item,calls,signatures,setSession:s=>{session=s;}};
}
test('authenticated inbox and signed accept/decline match v2 contract', async()=>{
  for(const decision of ['accept','decline']){
    const f=fixture(), inbox=new RecipientInbox(domain,f.ports);
    assert.equal((await inbox.load()).length,1);
    await inbox.decide(digest,decision);
    assert.deepEqual(f.signatures[0].bytes,consentBytes(domain,digest,decision,nonce));
    assert.equal(new TextDecoder().decode(f.signatures[0].bytes),
      'stellar-reclaim.recipient-consent.v1\nTest SDF Network ; September 2015\n'+JSON.stringify({domain,network:'testnet',digest,decision,nonce}));
    assert.equal(inbox.snapshot[0].status,decision);
    assert.equal(f.calls.length,2);
    await assert.rejects(inbox.decide(digest,decision));
  }
});
test('missing or changed session cannot display or submit private requests',async()=>{
  const f=fixture(), inbox=new RecipientInbox(domain,f.ports);
  await inbox.load();
  f.setSession(null);
  assert.deepEqual(inbox.snapshot,[]);
  await assert.rejects(inbox.load());
  await assert.rejects(inbox.decide(digest,'accept'));
  assert.equal(f.calls.length,1);
});
test('wallet cancellation and account switch during signing never submit',async()=>{
  for(const cancel of [true,false]){
    const f=fixture();
    f.ports.sign=async()=>{if(cancel) throw Error('cancelled'); f.setSession(null); return 'e'.repeat(128);};
    const inbox=new RecipientInbox(domain,f.ports);
    await inbox.load();
    await assert.rejects(inbox.decide(digest,'accept'));
    assert.equal(f.calls.length,1);
  }
});
test('expired and foreign digest cannot be signed',async()=>{
  const f=fixture(); f.item.expiresAt=10;
  const inbox=new RecipientInbox(domain,f.ports);
  await inbox.load();
  await assert.rejects(inbox.decide(digest,'accept'));
  await assert.rejects(inbox.decide('f'.repeat(64),'decline'));
  assert.equal(f.signatures.length,0);
});
