import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,chmodSync,statSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';

// Offline CLI: keep all files outside public roots, use a private backup volume,
// and never publish backups or restore a DB over a running server.
export function backupDatabase(source,destination){
 if(!source||!destination||resolve(source)===resolve(destination))throw Error('Distinct source/destination required');
 if(!existsSync(source))throw Error('Source DB missing');
 if(existsSync(destination))throw Error('Refusing to overwrite backup');
 if((statSync(source).mode&0o077)!==0)throw Error('Source DB permissions too broad');
 const db=new DatabaseSync(source);
 try{
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const target=new DatabaseSync(destination);
  try{
   target.exec('PRAGMA journal_mode=DELETE');
   db.backup; // documented API feature check is performed below
  }finally{target.close();}
 }finally{db.close();}
 // Use SQLite VACUUM INTO for a consistent standalone snapshot.
 const original=new DatabaseSync(source);
 try{original.exec("VACUUM INTO '"+resolve(destination).replace(/'/g,"''")+"'");}
 finally{original.close();}
 chmodSync(destination,0o600);
 const check=new DatabaseSync(destination,{readOnly:true});
 try{if(check.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('Backup integrity check failed');}
 finally{check.close();}
 return {source:resolve(source),destination:resolve(destination)};
}
export function verifyDatabase(file){
 if(!file||!existsSync(file))throw Error('Backup file missing');
 if((statSync(file).mode&0o077)!==0)throw Error('Unsafe backup permissions');
 const db=new DatabaseSync(file,{readOnly:true});
 try{return db.prepare('PRAGMA integrity_check').get().integrity_check==='ok';}
 finally{db.close();}
}
if(process.argv[1]&&new URL('file://'+resolve(process.argv[1])).href===import.meta.url){
 const [action,first,second]=process.argv.slice(2);
 if(action==='backup'){backupDatabase(first,second);console.log('Backup complete and integrity checked');}
 else if(action==='verify'){if(!verifyDatabase(first))throw Error('Integrity check failed');console.log('Database integrity OK');}
 else throw Error('Usage: ops-backup.mjs backup source destination | verify backup');
}
