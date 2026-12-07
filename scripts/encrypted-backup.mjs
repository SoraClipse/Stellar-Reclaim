/** Issue #70: offline encrypted, authenticated SQLite snapshots and isolated restore.
 * Secret is supplied out of band; never passed as a CLI argument or logged.
 */
import {DatabaseSync} from 'node:sqlite';
import {createCipheriv,createDecipheriv,randomBytes,scryptSync} from 'node:crypto';
import {readFileSync,writeFileSync,statSync,existsSync,chmodSync,unlinkSync,mkdtempSync,renameSync,rmSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {backupDatabase,verifyDatabase} from './ops-backup.mjs';

const MAGIC=Buffer.from('RECLAIM-BACKUP-V1\n');
const MAX_BYTES=256*1024*1024;
function guard(path){
 if(typeof path!=='string'||!path.startsWith('/')||!existsSync(path)||!statSync(path).isFile()||
   (statSync(path).mode&0o077)!==0)throw Error('Missing or unsafe private file');
}
const secretCheck=password=>{if(typeof password!=='string'||password.length<20||password.length>1024)throw Error('Require a strong backup passphrase');};
const safeDir=path=>{if((statSync(dirname(resolve(path))).mode&0o077)!==0)throw Error('Private 0700 directory required');};
const key=(password,salt)=>scryptSync(password,salt,32,{N:16384,r:8,p:1,maxmem:32*1024*1024});
function verifiedBytes(file){
 guard(file);
 if(statSync(file).size>MAX_BYTES)throw Error('Backup size limit exceeded');
 if(!verifyDatabase(file))throw Error('SQLite integrity check failed');
 return readFileSync(file);
}
export function createEncryptedBackup(source,destination,{passphrase}={}){
 secretCheck(passphrase);guard(source);safeDir(destination);
 if(resolve(source)===resolve(destination)||existsSync(destination))throw Error('Destination must not exist');
 const temp=mkdtempSync(join(tmpdir(),'reclaim-snapshot-'),{encoding:'utf8'});
 const snapshot=join(temp,'snapshot.sqlite');
 try{
  chmodSync(temp,0o700);
  backupDatabase(source,snapshot);
  const plaintext=verifiedBytes(snapshot),salt=randomBytes(16),iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key(passphrase,salt),iv);
  cipher.setAAD(MAGIC);
  const output=Buffer.concat([MAGIC,salt,iv,cipher.update(plaintext),cipher.final(),cipher.getAuthTag()]);
  writeFileSync(destination,output,{flag:'wx',mode:0o600});
  chmodSync(destination,0o600);
  return {bytes:output.length,format:'aes-256-gcm',integrityChecked:true};
 }finally{rmSync(temp,{recursive:true,force:true});}
}
function decrypt(backup,passphrase){
 guard(backup);
 const data=readFileSync(backup);
 if(data.length<MAGIC.length+16+12+16+16||data.length>MAX_BYTES+1024||
    !data.subarray(0,MAGIC.length).equals(MAGIC))throw Error('Invalid encrypted backup envelope');
 const start=MAGIC.length,salt=data.subarray(start,start+16),iv=data.subarray(start+16,start+28);
 const encrypted=data.subarray(start+28,-16),tag=data.subarray(-16);
 const decipher=createDecipheriv('aes-256-gcm',key(passphrase,salt),iv);
 decipher.setAAD(MAGIC);decipher.setAuthTag(tag);
 return Buffer.concat([decipher.update(encrypted),decipher.final()]);
}
/** Restore only into a previously nonexistent file in a private directory. */
export function restoreEncryptedBackup(backup,destination,{passphrase}={}){
 secretCheck(passphrase);safeDir(destination);
 if(existsSync(destination)||resolve(backup)===resolve(destination))throw Error('Refusing restore overwrite');
 const bytes=decrypt(backup,passphrase);
 if(bytes.length>MAX_BYTES)throw Error('Restored database too large');
 // Exclusive-create first, integrity-verify, and unlink on any failure.
 try{
  writeFileSync(destination,bytes,{flag:'wx',mode:0o600});
  chmodSync(destination,0o600);
  if(!verifyDatabase(destination))throw Error('Restored database integrity failed');
  const db=new DatabaseSync(destination,{readOnly:true});
  try{
   const migrations=db.prepare('SELECT COUNT(*) AS n FROM schema_migrations WHERE version=1').get();
   if(migrations.n!==1)throw Error('Invalid recovery schema');
  }finally{db.close();}
  return {restored:true,integrityChecked:true};
 }catch(e){try{unlinkSync(destination);}catch{}throw e;}
}
/** The drill never overwrites a running database. */
export function isolatedRestoreDrill(backup,{passphrase}={}){
 const dir=mkdtempSync(join(tmpdir(),'reclaim-restore-drill-')),file=join(dir,'restore.sqlite');
 try{return restoreEncryptedBackup(backup,file,{passphrase});}
 finally{rmSync(dir,{recursive:true,force:true});}
}
