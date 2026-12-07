import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {PersistentQuotaAdapter} from '../src/persistent-quotas.mjs';
const temp=fn=>{const dir=mkdtempSync(join(tmpdir(),'quota66-'));try{return fn(dir);}finally{rmSync(dir,{force:true,recursive:true});}};
test('atomic quotas persist across multiple workers, expire and isolate identities',()=>temp(dir=>{
 let now=1000;const file=join(dir,'quota.db'),a=new PersistentQuotaAdapter(file,{now:()=>now}),b=new PersistentQuotaAdapter(file,{now:()=>now});
 try{
  assert.equal(a.check('auth','walletA',2,3000),true);
  assert.equal(b.check('auth','walletA',2,3000),true);
  assert.equal(a.check('auth','walletA',2,3000),false);
  assert.equal(b.check('auth','walletB',2,3000),true);
  assert.equal(b.check('request','walletA',2,3000),true);
  const keys=a.db.prepare('SELECT key_hash FROM secure_quotas').all();
  assert.equal(keys.every(x=>/^[a-f0-9]{64}$/.test(x.key_hash)),true);
  assert.doesNotMatch(JSON.stringify(keys),/walletA|walletB/);
  a.db.exec('BEGIN IMMEDIATE');
  assert.equal(b.check('auth','other',1,1000),false,'fail closed under write contention');
  a.db.exec('ROLLBACK');
  now=4001;assert.equal(b.check('auth','walletA',2,3000),true);
  assert.ok(a.prune()>=1);
 }finally{a.close();b.close();}
}));
test('bounded quota cardinality and invalid keys are rejected without disclosure',()=>temp(dir=>{
 const q=new PersistentQuotaAdapter(join(dir,'quota.db'),{now:()=>1000,maxKeys:2});
 try{
  assert.equal(q.check('endpoint','one',1,3000),true);
  assert.equal(q.check('endpoint','two',1,3000),true);
  assert.equal(q.check('endpoint','three',1,3000),false);
  assert.equal(q.db.prepare('SELECT COUNT(*) n FROM secure_quotas').get().n,2);
  assert.throws(()=>q.check('bad/with/slashes','actor',1,3000),/invalid_request/);
  assert.throws(()=>q.check('endpoint','x'.repeat(513),1,3000),/invalid_request/);
 }finally{q.close();}
}));
test('distinct process quotas permit only one claimant for shared limit',()=>temp(dir=>{
 const file=join(dir,'quota.db'),moduleUrl=new URL('../src/persistent-quotas.mjs',import.meta.url).href;
 const code="import {PersistentQuotaAdapter} from "+JSON.stringify(moduleUrl)+";const q=new PersistentQuotaAdapter("+JSON.stringify(file)+",{now:()=>1000});process.stdout.write(String(q.check('shared','key',1,60000)));q.close();";
 const args=['--input-type=module','-e',code];
 assert.equal(execFileSync(process.execPath,args,{encoding:'utf8'}),'true');
 assert.equal(execFileSync(process.execPath,args,{encoding:'utf8'}),'false');
}));
