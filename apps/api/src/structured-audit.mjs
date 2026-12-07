/** Issue #68: allowlisted, structured audit events. No freeform untrusted value is logged. */
import {randomUUID} from 'node:crypto';
const ACTIONS=new Set(['auth_issued','auth_rejected','logout','request_created','consent_recorded','refund_verified','quota_rejected','worker_started','worker_completed','worker_failed','backup_created','restore_checked']);
const RESULTS=new Set(['ok','rejected','error']);
const HEX=/^[0-9a-f]{32}$/;
export class AuditLogError extends Error{constructor(code){super(code);this.name='AuditLogError';this.code=code;}}
export function safeCorrelationId(value){
 return typeof value==='string'&&HEX.test(value)?value:randomUUID().replace(/-/g,'');
}
export function redactedAuditRecord(input,now=Math.floor(Date.now()/1000)){
 if(!input||!ACTIONS.has(input.action)||!RESULTS.has(input.outcome)||!Number.isSafeInteger(now)||now<0)
  throw new AuditLogError('invalid_audit_event');
 // Deliberately construct the record from allowlisted fields; ignore ALL other
 // attacker-provided keys, including credentials, notes, headers and payloads.
 return Object.freeze({version:1,time:now,correlationId:safeCorrelationId(input.correlationId),
  action:input.action,outcome:input.outcome});
}
export class StructuredAuditLog{
 constructor(db,{now=()=>Math.floor(Date.now()/1000),retentionSeconds=30*86400,write=null}={}){
  if(!Number.isSafeInteger(retentionSeconds)||retentionSeconds<3600||retentionSeconds>90*86400)
   throw new AuditLogError('invalid_retention');
  this.db=db;this.now=now;this.retentionSeconds=retentionSeconds;this.write=write;
  db.exec(`CREATE TABLE IF NOT EXISTS security_audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL,
    time INTEGER NOT NULL,
    correlation_id TEXT NOT NULL CHECK(length(correlation_id)=32),
    action TEXT NOT NULL,outcome TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS security_audit_time ON security_audit_events(time);`);
 }
 record(input){
  const event=redactedAuditRecord(input,this.now());
  this.db.prepare('INSERT INTO security_audit_events(version,time,correlation_id,action,outcome) VALUES(?,?,?,?,?)')
   .run(event.version,event.time,event.correlationId,event.action,event.outcome);
  if(this.write)this.write(JSON.stringify(event));
  return event.correlationId;
 }
 prune(){
  const at=this.now();
  this.db.exec('BEGIN IMMEDIATE');
  try{const count=this.db.prepare('DELETE FROM security_audit_events WHERE time<?').run(at-this.retentionSeconds).changes;
   this.db.exec('COMMIT');return count;
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
}
