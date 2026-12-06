import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,statSync,chmodSync} from 'node:fs';
import {dirname,resolve} from 'node:path';

// SQLite is a single-host shared limiter: multiple processes must use the SAME
// durable database file. Never use a per-replica file or a network filesystem.
export class DistributedLimiter {
 constructor(filename,{now=()=>Date.now(),failClosed=true}={}){
  if(!filename||filename===':memory:'||!resolve(filename).startsWith('/'))throw Error('Durable absolute limiter path required');
  const directory=dirname(resolve(filename));
  mkdirSync(directory,{recursive:true,mode:0o700});
  this.db=new DatabaseSync(resolve(filename));
  this.now=now;
  this.failClosed=failClosed;
  this.db.exec('PRAGMA busy_timeout=500;PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS ops_limits (key TEXT PRIMARY KEY,count INTEGER NOT NULL,until INTEGER NOT NULL);');
  try{chmodSync(filename,0o600);}catch(e){this.db.close();throw e;}
  if((statSync(filename).mode&0o077)!==0){this.db.close();throw Error('Limiter file permissions are too broad');}
  this.read=this.db.prepare('SELECT count,until FROM ops_limits WHERE key=?');
  this.upsert=this.db.prepare('INSERT INTO ops_limits(key,count,until) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET count=excluded.count,until=excluded.until');
 }
 check(scope,identity,limit,windowMs){
  if(!scope||!identity||typeof identity!=='string'||identity.length>512||!Number.isSafeInteger(limit)||limit<1||!Number.isSafeInteger(windowMs)||windowMs<1)throw Error('Invalid limit parameters');
  const key=createHash('sha256').update(scope+'\0'+identity).digest('hex'),now=this.now();
  try{
   this.db.exec('BEGIN IMMEDIATE');
   const row=this.read.get(key);
   if(row&&row.until>now&&row.count>=limit){this.db.exec('ROLLBACK');return false;}
   const count=row&&row.until>now?row.count+1:1;
   this.upsert.run(key,count,now+windowMs*(count===1?1:0)+(count===1?0:row.until-now));
   this.db.exec('COMMIT');return true;
  }catch(e){
   try{this.db.exec('ROLLBACK');}catch{}
   if(this.failClosed)return false;
   throw e;
  }
 }
 close(){this.db.close();}
}
