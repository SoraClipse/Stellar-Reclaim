/** Issue #67: central, durable bearer-token lifecycle. Never store or log plaintext tokens. */
import {createHash} from 'node:crypto';
const HEX=/^[0-9a-f]{64}$/;
const digest=value=>createHash('sha256').update(value).digest('hex');
export class SessionLifecycleError extends Error{
 constructor(code){super(code);this.name='SessionLifecycleError';this.code=code;}
}
export class SessionLifecycle{
 constructor(db,{now=()=>Math.floor(Date.now()/1000)}={}){
  this.db=db;this.now=now;
  db.exec(`CREATE TABLE IF NOT EXISTS api_sessions(
    token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
    account TEXT NOT NULL,network TEXT NOT NULL CHECK(network IN ('testnet','public')),
    origin TEXT NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS api_sessions_expiry ON api_sessions(expires_at);`);
  this.active=db.prepare('SELECT account,network,origin FROM api_sessions WHERE token_hash=? AND expires_at>?');
  this.remove=db.prepare('DELETE FROM api_sessions WHERE token_hash=? AND account=? AND network=? AND origin=? AND expires_at>?');
 }
 issue({token,account,network,origin,ttlSeconds=900}){
  const at=this.now();
  if(typeof token!=='string'||!HEX.test(token)||typeof account!=='string'||!account||
    network!=='testnet'||typeof origin!=='string'||!origin||
    !Number.isSafeInteger(ttlSeconds)||ttlSeconds<1||ttlSeconds>900||!Number.isSafeInteger(at)||at<0)
   throw new SessionLifecycleError('invalid_session');
  this.db.prepare('INSERT INTO api_sessions(token_hash,account,network,origin,expires_at) VALUES(?,?,?,?,?)')
   .run(digest(token),account,network,origin,at+ttlSeconds);
  return {expiresIn:ttlSeconds};
 }
 authenticate(token,network,origin){
  if(typeof token!=='string'||!HEX.test(token))return null;
  const row=this.active.get(digest(token),this.now());
  return row?.network===network&&row?.origin===origin?row:null;
 }
 revoke({token,account,network,origin}){
  if(typeof token!=='string'||!HEX.test(token)||!account||!origin||network!=='testnet')
   throw new SessionLifecycleError('invalid_session');
  // Atomic conditional deletion: concurrent retries cannot resurrect the session.
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const result=this.remove.run(digest(token),account,network,origin,this.now()).changes===1;
   this.db.exec('COMMIT');return result;
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 prune(){return this.db.prepare('DELETE FROM api_sessions WHERE expires_at<=?').run(this.now()).changes;}
}
