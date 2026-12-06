import {DatabaseSync} from 'node:sqlite';
import {existsSync,statSync} from 'node:fs';
import {resolve} from 'node:path';

// Retain audit/recovery records. Purge ONLY expired short-lived credentials.
// Run during an approved, backed-up maintenance window on the same host.
export function pruneExpiredCredentials(filename,{now=Math.floor(Date.now()/1000),graceSeconds=86400}={}){
 if(!filename||!existsSync(filename)||!Number.isSafeInteger(now)||!Number.isSafeInteger(graceSeconds)||graceSeconds<0)throw Error('Invalid maintenance input');
 if((statSync(filename).mode&0o077)!==0)throw Error('Database permissions too broad');
 const db=new DatabaseSync(resolve(filename));
 try{
  db.exec('PRAGMA busy_timeout=2000;BEGIN IMMEDIATE');
  try{
   const cutoff=now-graceSeconds;
   const challenges=db.prepare('DELETE FROM wallet_challenges WHERE expires_at < ?').run(cutoff).changes;
   const sessions=db.prepare('DELETE FROM api_sessions WHERE expires_at < ?').run(cutoff).changes;
   db.exec('COMMIT');
   return {challenges,sessions};
  }catch(e){db.exec('ROLLBACK');throw e;}
 }finally{db.close();}
}
if(process.argv[1]&&new URL('file://'+resolve(process.argv[1])).href===import.meta.url){
 const [action,file]=process.argv.slice(2);
 if(action!=='prune'||!file)throw Error('Usage: ops-maintenance.mjs prune /private/path/data.sqlite');
 const counts=pruneExpiredCredentials(file);
 console.log(JSON.stringify({event:'expired_credential_prune',...counts}));
}
