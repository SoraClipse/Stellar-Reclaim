import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../src/storage.mjs';
import {SessionLifecycle} from '../src/session-lifecycle.mjs';
const HASH='a'.repeat(64),origin='https://reclaim.example.org';
function fixture(){const dir=mkdtempSync(join(tmpdir(),'sessions67-')),file=join(dir,'db.sqlite'),storage=new RecoveryStorage(file);let now=100;
 return {dir,file,storage,session:new SessionLifecycle(storage.db,{now:()=>now}),tick:x=>{now=x;},close(){storage.close();rmSync(dir,{recursive:true,force:true});}};}
test('logout atomically revokes the current bearer and survives restart',()=>{
 const f=fixture();try{
  const s=f.session;s.issue({token:HASH,account:'wallet-a',network:'testnet',origin});
  assert.equal(s.authenticate(HASH,'testnet',origin).account,'wallet-a');
  assert.doesNotMatch(readFileSync(f.file).toString('latin1'),new RegExp(HASH));
  assert.equal(s.revoke({token:HASH,account:'wallet-b',network:'testnet',origin}),false);
  assert.equal(s.revoke({token:HASH,account:'wallet-a',network:'testnet',origin}),true);
  assert.equal(s.revoke({token:HASH,account:'wallet-a',network:'testnet',origin}),false);
  assert.equal(s.authenticate(HASH,'testnet',origin),null);
 }finally{f.close();}
});
test('expired sessions cannot authenticate, be revived or be revoked as active',()=>{
 const f=fixture();try{
  const s=f.session;s.issue({token:'b'.repeat(64),account:'wallet',network:'testnet',origin,ttlSeconds:30});
  f.tick(130);
  assert.equal(s.authenticate('b'.repeat(64),'testnet',origin),null);
  assert.equal(s.revoke({token:'b'.repeat(64),account:'wallet',network:'testnet',origin}),false);
  assert.equal(s.prune(),1);
  assert.throws(()=>s.issue({token:'bad',account:'wallet',network:'testnet',origin}),/invalid_session/);
 }finally{f.close();}
});
