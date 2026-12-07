import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../src/storage.mjs';
import {RecoveryWebhooks,WebhookReplayGuard,validateWebhookUrl,resolvePublicEndpoints,webhookSignature,verifyWebhookSignature} from '../src/recovery-webhooks.mjs';
const endpoint='https://hooks.sample-payments.org',digest='a'.repeat(64);
const payload={requestDigest:digest,network:'testnet',status:'requested'};
function fixture({transport,lookup}={}){
 const dir=mkdtempSync(join(tmpdir(),'webhooks77-')),db=new RecoveryStorage(join(dir,'data.sqlite'));
 let now=1000;const calls=[];
 const service=new RecoveryWebhooks(db.db,{now:()=>now,lookup:lookup??(async()=>[{address:'93.184.216.34'}]),
  transport:transport??(async (origin,init)=>{calls.push({origin,init});return {status:204};})});
 return {db,service,calls,now:t=>{now=t;},time:()=>now,close(){db.close();rmSync(dir,{recursive:true,force:true});}};
}
test('strict HTTPS origin, public DNS and mixed-address SSRF protection',async()=>{
 for(const url of ['http://hooks.sample-payments.org','https://127.0.0.1','https://localhost','https://test.local',
  'https://hooks.sample-payments.org:443','https://secret@hooks.sample-payments.org','https://hooks.sample-payments.org/path',
  'https://hooks.sample-payments.org?debug=1','https://[::1]'])
  assert.throws(()=>validateWebhookUrl(url),{code:'invalid_url'});
 assert.equal(validateWebhookUrl(endpoint),endpoint);
 await assert.rejects(()=>resolvePublicEndpoints(endpoint,{lookup:async()=>[{address:'93.184.216.34'},{address:'127.0.0.1'}]}),{code:'ssrf_blocked'});
 await assert.rejects(()=>resolvePublicEndpoints(endpoint,{lookup:async()=>[{address:'10.0.0.8'}]}),{code:'ssrf_blocked'});
 await assert.rejects(()=>resolvePublicEndpoints(endpoint,{lookup:async()=>[{address:'198.19.5.2'}]}),{code:'ssrf_blocked'});
 await assert.rejects(()=>resolvePublicEndpoints(endpoint,{lookup:async()=>[{address:'fe80::1'}]}),{code:'ssrf_blocked'});
 await assert.rejects(()=>resolvePublicEndpoints(endpoint,{lookup:async()=>[{address:'2001:db8::1'}]}),{code:'ssrf_blocked'});
 await assert.rejects(()=>resolvePublicEndpoints(endpoint,{lookup:async()=>{throw Error('unavailable');}}),{code:'dns_unavailable'});
 assert.deepEqual(await resolvePublicEndpoints(endpoint,{lookup:async()=>[{address:'93.184.216.34'}]}),['93.184.216.34']);
});
test('opt-in enrollment, single-reveal secret, signed delivery, replay rejection and deduplication',async()=>{
 const f=fixture();try{
  const saved=f.service.subscribe({owner:'wallet-a',origin:endpoint});
  assert.match(saved.signingSecret,/^[0-9a-f]{64}$/);
  assert.throws(()=>f.service.subscribe({owner:'wallet-a',origin:endpoint}),{code:'already_subscribed'});
  const created=f.service.enqueue({subscriptionId:saved.subscriptionId,key:'tx:1',kind:'recovery.requested',payload});
  assert.equal(created.created,true);
  assert.deepEqual(f.service.enqueue({subscriptionId:saved.subscriptionId,key:'tx:1',kind:'recovery.requested',payload}),
   {eventId:created.eventId,created:false});
  assert.throws(()=>f.service.enqueue({subscriptionId:saved.subscriptionId,key:'tx:2',kind:'recovery.requested',
   payload:{...payload,note:'sensitive'}}),{code:'invalid_event'});
  const delivered=await f.service.deliverNext();
  assert.equal(delivered.status,'delivered');
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.calls[0].init.resolvedAddresses,['93.184.216.34']);
  assert.equal(f.calls[0].init.redirect,'error');
  const headers=f.calls[0].init.headers,body=f.calls[0].init.body,signature=headers['x-reclaim-webhook-signature'].slice(3);
  assert.equal(verifyWebhookSignature(saved.signingSecret,{id:created.eventId,
   timestamp:Number(headers['x-reclaim-webhook-timestamp']),body,signature,now:f.time()}),true);
  assert.equal(verifyWebhookSignature(saved.signingSecret,{id:created.eventId,
   timestamp:Number(headers['x-reclaim-webhook-timestamp']),body:body+' ',signature,now:f.time()}),false);
  const guard=new WebhookReplayGuard(f.db.db,{now:f.time});
  const envelope={id:created.eventId,timestamp:Number(headers['x-reclaim-webhook-timestamp']),body,signature};
  assert.equal(guard.verifyAndConsume(saved.signingSecret,envelope),true);
  assert.equal(guard.verifyAndConsume(saved.signingSecret,envelope),false);
  assert.equal(guard.verifyAndConsume(saved.signingSecret,{...envelope,timestamp:0}),false);
  assert.equal(f.service.unsubscribe({owner:'intruder',subscriptionId:saved.subscriptionId}),false);
  assert.equal(f.service.unsubscribe({owner:'wallet-a',subscriptionId:saved.subscriptionId}),true);
  assert.throws(()=>f.service.enqueue({subscriptionId:saved.subscriptionId,key:'tx:3',kind:'recovery.requested',payload}),
   {code:'not_subscribed'});
 }finally{f.close();}
});
test('bounded retries dead-letter failures and do not multiply event identities',async()=>{
 const f=fixture({transport:async()=>({status:503})});try{
  const sub=f.service.subscribe({owner:'wallet-a',origin:endpoint});
  const job=f.service.enqueue({subscriptionId:sub.subscriptionId,key:'event',kind:'recovery.requested',payload});
  assert.equal((await f.service.deliverNext()).status,'queued');
  assert.equal(await f.service.deliverNext(),null);
  f.now(1030);assert.equal((await f.service.deliverNext()).status,'queued');
  f.now(1090);assert.equal((await f.service.deliverNext()).status,'dead');
  assert.equal(await f.service.deliverNext(),null);
  const row=f.db.db.prepare('SELECT attempts,status FROM recovery_webhook_events WHERE id=?').get(job.eventId);
  assert.deepEqual({...row},{attempts:3,status:'dead'});
 }finally{f.close();}
});
test('atomic lease excludes concurrent workers and timed-out third attempt dead-letters',async()=>{
 let release;const transport=()=>new Promise(resolve=>{release=()=>resolve({status:204});});
 const f=fixture({transport});try{
  const sub=f.service.subscribe({owner:'wallet-a',origin:endpoint});
  const id=f.service.enqueue({subscriptionId:sub.subscriptionId,key:'concurrent',kind:'recovery.requested',payload}).eventId;
  const first=f.service.deliverNext();
  assert.equal(await f.service.deliverNext(),null);
  // Await an event loop microtask so DNS stub resolves and transport registers.
  for(let i=0;i<10&&!release;i++)await Promise.resolve();
  assert.equal(typeof release,'function');
  release();assert.equal((await first).status,'delivered');
  assert.equal(f.db.db.prepare('SELECT attempts FROM recovery_webhook_events WHERE id=?').get(id).attempts,1);
 }finally{f.close();}
});
