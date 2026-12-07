/** Issue #66: persistent fixed-window quotas for workers sharing one local SQLite file.
 * Never use separate per-replica files, network filesystems, or raw account identifiers.
 */
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,statSync,chmodSync,lstatSync} from 'node:fs';
import {dirname,resolve,isAbsolute} from 'node:path';

const MAX_KEYS=50_000;
const MAX_WINDOW=86_400_000;
const MAX_LIMIT=100_000;
export class QuotaError extends Error{
 constructor(code){super(code);this.name='QuotaError';this.code=code;}
}
function validName(s){return typeof s==='string'&&s.length>0&&s.length<=128&&/^[a-zA-Z0-9_.:-]+$/.test(s);}
function validNumber(n,min,max){return Number.isSafeInteger(n)&&n>=min&&n<=max;}
export class PersistentQuotaAdapter{
 constructor(filename,{now=()=>Date.now(),maxKeys=MAX_KEYS}={}){
  if(typeof filename!=='string'||!isAbsolute(filename)||filename===':memory:'||
     !validNumber(maxKeys,1,MAX_KEYS))throw new QuotaError('invalid_storage');
  const path=resolve(filename),directory=dirname(path);
  mkdirSync(directory,{recursive:true,mode:0o700});
  if((statSync(directory).mode&0o077)!==0)throw new QuotaError('unsafe_directory');
  try{if(lstatSync(path).isSymbolicLink())throw new QuotaError('unsafe_file');}catch(e){if(e.code!=='ENOENT')throw e;}
  this.db=new DatabaseSync(path);
  this.path=path;this.now=now;this.maxKeys=maxKeys;
  this.db.exec(`PRAGMA journal_mode=WAL;PRAGMA busy_timeout=1500;
   CREATE TABLE IF NOT EXISTS secure_quotas(
    key_hash TEXT PRIMARY KEY CHECK(length(key_hash)=64),
    used INTEGER NOT NULL CHECK(used>0),
    deadline INTEGER NOT NULL CHECK(deadline>=0));
   CREATE INDEX IF NOT EXISTS secure_quotas_deadline ON secure_quotas(deadline);`);
  chmodSync(path,0o600);
  if((statSync(path).mode&0o077)!==0){this.db.close();throw new QuotaError('unsafe_file');}
  this.select=this.db.prepare('SELECT used,deadline FROM secure_quotas WHERE key_hash=?');
  this.write=this.db.prepare('INSERT INTO secure_quotas VALUES(?,?,?) ON CONFLICT(key_hash) DO UPDATE SET used=excluded.used,deadline=excluded.deadline');
  this.remove=this.db.prepare('DELETE FROM secure_quotas WHERE deadline<=?');
  this.count=this.db.prepare('SELECT count(*) AS n FROM secure_quotas');
 }
 /** A false result means quota exhausted, storage full or unavailable. Never expose key presence. */
 check(scope,identity,limit,windowMs){
  if(!validName(scope)||typeof identity!=='string'||identity.length===0||identity.length>512||
     !validNumber(limit,1,MAX_LIMIT)||!validNumber(windowMs,1,MAX_WINDOW))throw new QuotaError('invalid_request');
  const tick=this.now();
  if(!validNumber(tick,0,Number.MAX_SAFE_INTEGER)||tick>Number.MAX_SAFE_INTEGER-windowMs)throw new QuotaError('invalid_clock');
  const key=createHash('sha256').update(JSON.stringify([scope,identity])).digest('hex');
  try{
   this.db.exec('BEGIN IMMEDIATE');
   const prior=this.select.get(key);
   const active=prior&&prior.deadline>tick;
   if(active&&prior.used>=limit){this.db.exec('COMMIT');return false;}
   if(!active&&this.count.get().n>=this.maxKeys)this.remove.run(tick);
   if(!active&&!prior&&this.count.get().n>=this.maxKeys){this.db.exec('COMMIT');return false;}
   this.write.run(key,active?prior.used+1:1,active?prior.deadline:tick+windowMs);
   this.db.exec('COMMIT');return true;
  }catch{
   try{this.db.exec('ROLLBACK');}catch{}
   return false;
  }
 }
 prune(){const tick=this.now();if(!validNumber(tick,0,Number.MAX_SAFE_INTEGER))throw new QuotaError('invalid_clock');
  this.db.exec('BEGIN IMMEDIATE');
  try{const n=this.remove.run(tick).changes;this.db.exec('COMMIT');return n;}
  catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 close(){this.db.close();}
}
