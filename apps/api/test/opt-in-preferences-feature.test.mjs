import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../src/storage.mjs';
import {OptInNotificationPreferences,notificationTemplate} from '../src/opt-in-preferences.mjs';
const H=n=>n.toString(16).padStart(64,'0');
function fixture(){const dir=mkdtempSync(join(tmpdir(),'notify58-')),store=new RecoveryStorage(join(dir,'store.sqlite'));
 const preferences=new OptInNotificationPreferences(store.db,{now:()=>1000});
 return {preferences,store,close(){store.close();rmSync(dir,{recursive:true,force:true});}};}
test('no opt-in means no events; authenticated owner may opt in for selected kinds',()=>{
 const f=fixture();try{
  const service=f.preferences;
  assert.equal(service.enqueue({account:'owner',kind:'verified_refund',reference:H(1)}),false);
  assert.deepEqual(service.status({actor:'owner',account:'owner'}),{enabled:false,kinds:[]});
  assert.throws(()=>service.update({actor:'outsider',account:'owner',enabled:true,kinds:['verified_refund']}),/unauthorized/);
  assert.throws(()=>service.update({actor:'owner',account:'owner',enabled:true,kinds:['invalid']}),/invalid_preference/);
  assert.deepEqual(service.update({actor:'owner',account:'owner',enabled:true,kinds:['verified_refund']}),{enabled:true,kinds:['verified_refund']});
  assert.equal(service.enqueue({account:'owner',kind:'recipient_consent',reference:H(1)}),false);
  assert.equal(service.enqueue({account:'owner',kind:'verified_refund',reference:H(1)}),true);
  assert.equal(service.enqueue({account:'owner',kind:'verified_refund',reference:H(1)}),false);
 }finally{f.close();}
});
test('mocked delivery uses private templates, no account or reference leaks, and respects opt out',async()=>{
 const f=fixture();try{
  const service=f.preferences;service.update({actor:'owner',account:'owner',enabled:true,kinds:['recovery_request']});
  service.enqueue({account:'owner',kind:'recovery_request',reference:H(7)});
  const sent=[];
  assert.equal((await service.deliverMock({actor:'owner',account:'owner',deliver:async item=>sent.push(item)})).delivered,1);
  assert.equal(sent.length,1);
  assert.doesNotMatch(JSON.stringify(sent),/owner|0000000000000000000000000000000000000000000000000000000000000007/);
  assert.equal((await service.deliverMock({actor:'owner',account:'owner',deliver:async()=>{}})).delivered,0);
  assert.throws(()=>notificationTemplate({kind:'bad',reference:H(7)}),/invalid_event/);
  await assert.rejects(service.deliverMock({actor:'attacker',account:'owner',deliver:async()=>{}}),/unauthorized/);
  service.enqueue({account:'owner',kind:'recovery_request',reference:H(8)});
  service.update({actor:'owner',account:'owner',enabled:false,kinds:[]});
  assert.equal((await service.deliverMock({actor:'owner',account:'owner',deliver:async()=>{}})).delivered,0);
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM recovery_notification_events WHERE delivered_at IS NULL').get().n,0);
 }finally{f.close();}
});
test('delivery failures remain pending to retry; mock never becomes a live channel',async()=>{
 const f=fixture();try{
  const s=f.preferences;s.update({actor:'owner',account:'owner',enabled:true,kinds:['verified_refund']});
  s.enqueue({account:'owner',kind:'verified_refund',reference:H(9)});
  await assert.rejects(s.deliverMock({actor:'owner',account:'owner',deliver:async()=>{throw Error('mock-offline');}}),/mock-offline/);
  assert.equal((await s.deliverMock({actor:'owner',account:'owner',deliver:async()=>{}})).delivered,1);
 }finally{f.close();}
});
