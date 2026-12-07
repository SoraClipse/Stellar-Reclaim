/** Issue #69: durable work queue, exclusive leases, bounded retries and dead letters.
 * Exactly-once side effects still require an idempotent handler keyed by jobId.
 */
import {createHash,randomBytes} from 'node:crypto';
const KIND=/^[a-z][a-z0-9_-]{0,39}$/;
const KEY=/^[a-zA-Z0-9_.:-]{1,128}$/;
const MAX_PAYLOAD=4096;
export class JobQueueError extends Error{constructor(code){super(code);this.name='JobQueueError';this.code=code;}}
const fail=code=>{throw new JobQueueError(code);};
export class DurableJobQueue{
 constructor(db,{now=()=>Math.floor(Date.now()/1000),maxAttempts=3,leaseSeconds=30,retrySeconds=10}={}){
  if(![maxAttempts,leaseSeconds,retrySeconds].every(x=>Number.isSafeInteger(x)&&x>=1&&x<=3600)||maxAttempts>10)fail('invalid_configuration');
  this.db=db;this.now=now;this.maxAttempts=maxAttempts;this.leaseSeconds=leaseSeconds;this.retrySeconds=retrySeconds;
  db.exec(`CREATE TABLE IF NOT EXISTS durable_background_jobs(
   id TEXT PRIMARY KEY CHECK(length(id)=64),kind TEXT NOT NULL,
   idempotency_hash TEXT NOT NULL UNIQUE CHECK(length(idempotency_hash)=64),
   payload_json TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('queued','leased','succeeded','dead')),
   attempts INTEGER NOT NULL DEFAULT 0,run_at INTEGER NOT NULL,
   lease_token_hash TEXT,lease_until INTEGER,
   created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS durable_jobs_ready ON durable_background_jobs(status,run_at,lease_until);`);
 }
 transaction(fn){this.db.exec('BEGIN IMMEDIATE');
  try{const out=fn();this.db.exec('COMMIT');return out;}
  catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 enqueue({kind,key,payload,runAt=this.now()}){
  if(typeof kind!=='string'||!KIND.test(kind)||typeof key!=='string'||!KEY.test(key)||
   !Number.isSafeInteger(runAt)||runAt<0||payload===undefined)fail('invalid_job');
  let json;try{json=JSON.stringify(payload);}catch{fail('invalid_payload');}
  if(typeof json!=='string'||Buffer.byteLength(json)>MAX_PAYLOAD||json.length===0)fail('invalid_payload');
  const identity=createHash('sha256').update(JSON.stringify([kind,key])).digest('hex'),now=this.now();
  return this.transaction(()=>{
   const existing=this.db.prepare('SELECT id,kind,payload_json FROM durable_background_jobs WHERE idempotency_hash=?').get(identity);
   if(existing){if(existing.kind!==kind||existing.payload_json!==json)fail('idempotency_conflict');return {jobId:existing.id,created:false};}
   const jobId=randomBytes(32).toString('hex');
   this.db.prepare("INSERT INTO durable_background_jobs(id,kind,idempotency_hash,payload_json,status,run_at,created_at,updated_at) VALUES(?,?,?,?,'queued',?,?,?)")
    .run(jobId,kind,identity,json,runAt,now,now);
   return {jobId,created:true};
  });
 }
 lease({kind=null}={}){
  if(kind!==null&&!KIND.test(kind))fail('invalid_kind');
  return this.transaction(()=>{
   const at=this.now();
   // Reclaim expired leases and dead-letter jobs which have exhausted attempts.
   this.db.prepare("UPDATE durable_background_jobs SET status='dead',lease_token_hash=NULL,lease_until=NULL,updated_at=? WHERE status='leased' AND lease_until<=? AND attempts>=?").run(at,at,this.maxAttempts);
   const where=kind===null?"":" AND kind=?";
   const sql="SELECT * FROM durable_background_jobs WHERE ((status='queued' AND run_at<=?) OR (status='leased' AND lease_until<=? AND attempts<?))"+where+" ORDER BY run_at,created_at,id LIMIT 1";
   const row=this.db.prepare(sql).get(...(kind===null?[at,at,this.maxAttempts]:[at,at,this.maxAttempts,kind]));
   if(!row)return null;
   const token=randomBytes(32).toString('hex');
   this.db.prepare("UPDATE durable_background_jobs SET status='leased',attempts=attempts+1,lease_token_hash=?,lease_until=?,updated_at=? WHERE id=?")
    .run(createHash('sha256').update(token).digest('hex'),at+this.leaseSeconds,at,row.id);
   return {jobId:row.id,kind:row.kind,payload:JSON.parse(row.payload_json),leaseToken:token,attempt:row.attempts+1,leaseUntil:at+this.leaseSeconds};
  });
 }
 complete({jobId,leaseToken,success}){
  if(typeof jobId!=='string'||!/^[0-9a-f]{64}$/.test(jobId)||typeof leaseToken!=='string'||!/^[0-9a-f]{64}$/.test(leaseToken)||typeof success!=='boolean')fail('invalid_result');
  return this.transaction(()=>{
   const now=this.now(),row=this.db.prepare('SELECT * FROM durable_background_jobs WHERE id=?').get(jobId);
   const hash=createHash('sha256').update(leaseToken).digest('hex');
   if(!row||row.status!=='leased'||row.lease_until<=now||row.lease_token_hash!==hash)fail('invalid_lease');
   const next=success?'succeeded':row.attempts>=this.maxAttempts?'dead':'queued';
   const retry=success||next==='dead'?row.run_at:now+Math.min(3600,this.retrySeconds*2**(row.attempts-1));
   this.db.prepare('UPDATE durable_background_jobs SET status=?,run_at=?,lease_token_hash=NULL,lease_until=NULL,updated_at=? WHERE id=?')
    .run(next,retry,now,jobId);
   return {jobId,status:next,attempts:row.attempts};
  });
 }
 state(jobId){
  if(typeof jobId!=='string'||!/^[0-9a-f]{64}$/.test(jobId))fail('invalid_job');
  const row=this.db.prepare('SELECT status,attempts,run_at FROM durable_background_jobs WHERE id=?').get(jobId);
  return row?{status:row.status,attempts:row.attempts,runAt:row.run_at}:null;
 }
 deadLetters(limit=50){
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)fail('invalid_limit');
  return this.db.prepare("SELECT id,kind,attempts,updated_at FROM durable_background_jobs WHERE status='dead' ORDER BY updated_at DESC LIMIT ?").all(limit);
 }
}
