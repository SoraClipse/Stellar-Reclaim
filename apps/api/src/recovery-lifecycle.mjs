/** Issue #60: deterministic, immutable terminal lifecycle commands.
 * Settlement finalization is fed only by an independently verified port.
 */
import {VerifiedRefundStore} from './refund-store.mjs';
const HASH=/^[0-9a-f]{64}$/;
const FINAL=new Set(['cancelled','expired','declined','refunded']);
const ALLOWED=new Set(['requested','viewed','accepted','refund_submitted','partially_refunded','cancelled','expired','declined','refunded']);
export class LifecycleError extends Error{constructor(code){super(code);this.name='LifecycleError';this.code=code;}}
const fail=code=>{throw new LifecycleError(code);};
export class RecoveryLifecycleCommands{
 constructor(db,{now=()=>Math.floor(Date.now()/1000)}={}){
  this.db=db;this.now=now;this.credits=new VerifiedRefundStore(db);
  db.exec(`CREATE TABLE IF NOT EXISTS recovery_lifecycle (
   digest TEXT PRIMARY KEY REFERENCES recovery_requests(digest),
   status TEXT NOT NULL,version INTEGER NOT NULL CHECK(version>=0),
   updated_at INTEGER NOT NULL,settlement_key TEXT,
   terminal_at INTEGER);
   CREATE TABLE IF NOT EXISTS recovery_lifecycle_audit (
   digest TEXT NOT NULL,event_id TEXT NOT NULL,action TEXT NOT NULL,
   actor TEXT NOT NULL,at INTEGER NOT NULL,version INTEGER NOT NULL,
   PRIMARY KEY(digest,event_id));`);
  this.request=db.prepare('SELECT original_sender,recipient,expires_at,canonical_json FROM recovery_requests WHERE digest=?');
  this.state=db.prepare('SELECT * FROM recovery_lifecycle WHERE digest=?');
 }
 init(digest){
  if(!HASH.test(digest))fail('invalid_digest');
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const r=this.request.get(digest);
   if(!r)fail('not_found');
   const decision=this.db.prepare('SELECT decision FROM recipient_decisions WHERE request_digest=?').get(digest);
   const verified=this.credits.progress(digest);
   const status=verified.status==='refunded'?'refunded':verified.refundVerified?'partially_refunded':
    decision?.decision==='accept'?'accepted':decision?.decision==='decline'?'declined':'requested';
   this.db.prepare('INSERT OR IGNORE INTO recovery_lifecycle(digest,status,version,updated_at,terminal_at) VALUES(?,?,0,?,?)')
    .run(digest,status,this.now(),FINAL.has(status)?this.now():null);
   const out=this.state.get(digest);
   this.db.exec('COMMIT');return {status:out.status,version:out.version};
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 status(digest){
  if(!HASH.test(digest))fail('not_found');
  const row=this.state.get(digest);
  if(!row)fail('not_found');
  return {status:row.status,version:row.version,terminal:FINAL.has(row.status)};
 }
 /** Compare-and-swap updates avoid lost cancellation/settlement races. */
 command({digest,actor,action,eventId,expectedVersion,settlement=null}){
  if(!HASH.test(digest)||!HASH.test(eventId)||!['cancel','expire','settle'].includes(action)||
   !Number.isSafeInteger(expectedVersion)||expectedVersion<0)fail('invalid_command');
  const at=this.now();
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const request=this.request.get(digest),current=this.state.get(digest);
   if(!request||!current)fail('not_found');
   if(current.version!==expectedVersion)fail('version_conflict');
   if(FINAL.has(current.status))fail('terminal');
   const signed=JSON.parse(request.canonical_json);
   const verified=this.credits.progress(digest);
   let next;
   if(action==='cancel'){
    if(actor!==request.original_sender&&actor!==request.recipient)fail('unauthorized');
    if(['refund_submitted','partially_refunded'].includes(current.status)||verified.refundVerified)fail('settlement_in_progress');
    if(at>=request.expires_at)fail('expired');
    next='cancelled';
   }else if(action==='expire'){
    if(actor!=='system')fail('unauthorized');
    if(at<request.expires_at||!['requested','viewed'].includes(current.status)||verified.refundVerified)fail('not_expirable');
    next='expired';
   }else{
    if(actor!=='verified_settlement'||!settlement||settlement.verified!==true||!HASH.test(settlement.transactionHash)||
     !Number.isSafeInteger(settlement.operationIndex)||settlement.operationIndex<0||settlement.network!==signed.network)
     fail('unverified_settlement');
    if(!['accepted','refund_submitted','partially_refunded'].includes(current.status))fail('not_accepted');
    if(verified.status!=='refunded'||!verified.refundedOperations.some(x=>
      x.network===settlement.network&&x.transactionHash===settlement.transactionHash&&x.operationIndex===settlement.operationIndex))
     fail('unverified_settlement');
    const operationKey=settlement.network+':'+settlement.transactionHash+':'+settlement.operationIndex;
    const existing=this.db.prepare('SELECT digest FROM recovery_lifecycle WHERE settlement_key=?').get(operationKey);
    if(existing)fail('duplicate_settlement');
    next='refunded';
    settlement={...settlement,operationKey};
   }
   if(!ALLOWED.has(next))fail('invalid_state');
   const updated=this.db.prepare('UPDATE recovery_lifecycle SET status=?,version=version+1,updated_at=?,terminal_at=?,settlement_key=? WHERE digest=? AND version=? AND terminal_at IS NULL')
    .run(next,at,at,settlement?.operationKey??null,digest,expectedVersion);
   if(updated.changes!==1)fail('version_conflict');
   this.db.prepare('INSERT INTO recovery_lifecycle_audit VALUES(?,?,?,?,?,?)').run(digest,eventId,action,actor,at,expectedVersion+1);
   this.db.exec('COMMIT');
   return {status:next,version:expectedVersion+1,terminal:true};
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
}
