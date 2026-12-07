import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../src/storage.mjs';
import {ScopedRequestLinks} from '../src/request-links.mjs';
const H=n=>n.toString(16).padStart(64,'0');
const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'link59-')),store=new RecoveryStorage(join(dir,'db.sqlite')),digest=H(56);
 const request={network:'testnet',transactionHash:H(100),operationIndex:0,originalSender:A,recipient:B,requestedAmount:'5',expiresAt:1000};
 store.db.prepare('INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run(digest,'testnet',H(100),0,A,B,H(10),JSON.stringify(request),'signature',1000);
 let now=100;
 const service=new ScopedRequestLinks(store.db,{now:()=>now});
 return {service,digest,setNow:t=>{now=t;},close(){store.close();rmSync(dir,{recursive:true,force:true});}};
}
test('opaque links are scoped to authenticated wallet and reveal no data to strangers',()=>{
 const f=fixture();try{
  assert.throws(()=>f.service.create({actor:'stranger',digest:f.digest,viewer:B,expiresAt:150}),/not_found/);
  assert.throws(()=>f.service.create({actor:A,digest:f.digest,viewer:'outsider',expiresAt:150}),/not_found/);
  assert.throws(()=>f.service.create({actor:A,digest:f.digest,viewer:B,expiresAt:1001}),/invalid_link_expiry/);
  const link=f.service.create({actor:A,digest:f.digest,viewer:B,expiresAt:150});
  assert.match(link.token,/^[0-9a-f]{64}$/);
  assert.equal(link.url.includes(f.digest),false);
  assert.deepEqual(f.service.resolve({actor:B,token:link.token}),{digest:f.digest,scope:'request_metadata_only'});
  for(const token of ['bad',H(999),link.token]){
   assert.throws(()=>f.service.resolve({actor:'outsider',token}),/not_found/);
  }
  assert.throws(()=>f.service.revoke({actor:B,token:link.token}),/not_found/);
  assert.deepEqual(f.service.revoke({actor:A,token:link.token}),{revoked:true});
  assert.throws(()=>f.service.resolve({actor:B,token:link.token}),/not_found/);
 }finally{f.close();}
});
test('expiry, revocation and guessed tokens are indistinguishable and non-enumerable',()=>{
 const f=fixture();try{
  const link=f.service.create({actor:A,digest:f.digest,viewer:B,expiresAt:101});
  f.setNow(101);
  assert.throws(()=>f.service.resolve({actor:B,token:link.token}),/not_found/);
  assert.throws(()=>f.service.resolve({actor:B,token:H(998)}),/not_found/);
  assert.throws(()=>f.service.resolve({actor:B,token:'x'}),/not_found/);
  f.setNow(1000);
  assert.throws(()=>f.service.create({actor:A,digest:f.digest,viewer:B,expiresAt:1010}),/invalid_link_expiry/);
  assert.equal(f.service.revoke({actor:A,token:link.token}).revoked,true);
  assert.equal(f.service.revoke({actor:A,token:link.token}).revoked,false);
 }finally{f.close();}
});
