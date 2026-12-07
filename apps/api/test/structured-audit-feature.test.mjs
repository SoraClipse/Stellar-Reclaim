import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../src/storage.mjs';
import {StructuredAuditLog,redactedAuditRecord,safeCorrelationId} from '../src/structured-audit.mjs';
function fixture(){const dir=mkdtempSync(join(tmpdir(),'audit68-')),storage=new RecoveryStorage(join(dir,'db.sqlite'));let now=500;
 return {storage,now:t=>{now=t;},audit:new StructuredAuditLog(storage.db,{now:()=>now,retentionSeconds:3600}),close(){storage.close();rmSync(dir,{force:true,recursive:true});}};}
test('structured audits do not serialize forged headers, notes, keys or newline injections',()=>{
 const f=fixture();try{
  let captured;const logger=new StructuredAuditLog(f.storage.db,{now:()=>500,write:s=>{captured=s;}});
  const reference='e'.repeat(32);
  assert.equal(logger.record({action:'logout',outcome:'ok',correlationId:reference,token:'SECRET-TOKEN',notes:'private\ninjected',
   headers:{authorization:'Bearer private'},wallet:'walletABC'}),reference);
  const parsed=JSON.parse(captured);
  assert.deepEqual(Object.keys(parsed).sort(),['action','correlationId','outcome','time','version']);
  assert.doesNotMatch(captured,/SECRET|private|walletABC|injected|authorization/);
  assert.equal(parsed.correlationId,reference);
  assert.match(safeCorrelationId('junk\nerror: secrets'),/^[0-9a-f]{32}$/);
  assert.throws(()=>redactedAuditRecord({action:'bad\nsecret',outcome:'ok'}),/invalid_audit_event/);
 }finally{f.close();}
});
test('audit retention removes old structured entries and retains recent evidence',()=>{
 const f=fixture();try{
  f.audit.record({action:'auth_issued',outcome:'ok'});
  f.now(5000);f.audit.record({action:'logout',outcome:'ok'});
  assert.equal(f.audit.prune(),1);
  const rows=f.storage.db.prepare('SELECT action,time FROM security_audit_events').all();
  assert.deepEqual(rows.map(r=>r.action),['logout']);
 }finally{f.close();}
});
