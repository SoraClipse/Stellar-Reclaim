import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,chmodSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecoveryStorage} from '../src/storage.mjs';
import {createEncryptedBackup,restoreEncryptedBackup,isolatedRestoreDrill} from '../../../scripts/encrypted-backup.mjs';
const passphrase='demo-only-passphrase-very-long-and-unpredictable';
function fixture(){const dir=mkdtempSync(join(tmpdir(),'backup70-')),source=join(dir,'source.db'),snapshot=join(dir,'archive.enc'),restore=join(dir,'restore.db');
 const storage=new RecoveryStorage(source);
 storage.issueChallenge({network:'testnet',account:'wallet-fixture',nonce:'a'.repeat(64),expiresAt:10000});
 return {dir,storage,source,snapshot,restore,close(){storage.close();rmSync(dir,{recursive:true,force:true});}};}
test('AES-GCM backup omits plaintext, restores valid SQLite and passes isolated drill',()=>{
 const f=fixture();try{
  const result=createEncryptedBackup(f.source,f.snapshot,{passphrase});
  assert.equal(result.format,'aes-256-gcm');
  assert.equal((statSync(f.snapshot).mode&0o077),0);
  assert.doesNotMatch(readFileSync(f.snapshot).toString('latin1'),/wallet-fixture|SQLite format 3/);
  assert.equal(isolatedRestoreDrill(f.snapshot,{passphrase}).integrityChecked,true);
  assert.deepEqual(restoreEncryptedBackup(f.snapshot,f.restore,{passphrase}),{restored:true,integrityChecked:true});
  const check=new RecoveryStorage(f.restore);
  try{assert.equal(check.db.prepare('SELECT count(*) n FROM wallet_challenges').get().n,1);}
  finally{check.close();}
  assert.throws(()=>restoreEncryptedBackup(f.snapshot,f.restore,{passphrase}),/overwrite/);
 }finally{f.close();}
});
test('tampered ciphertext and wrong passphrases fail authentication before database creation',()=>{
 const f=fixture();try{
  createEncryptedBackup(f.source,f.snapshot,{passphrase});
  assert.throws(()=>restoreEncryptedBackup(f.snapshot,f.restore,{passphrase:'a completely different strong password'}));
  const bytes=readFileSync(f.snapshot);bytes[bytes.length-20]^=0x80;writeFileSync(f.snapshot,bytes,{mode:0o600});
  assert.throws(()=>restoreEncryptedBackup(f.snapshot,f.restore,{passphrase}));
  assert.throws(()=>readFileSync(f.restore),/ENOENT/);
 }finally{f.close();}
});
test('destination permissions and overwrite policy fail closed',()=>{
 const f=fixture();try{
  createEncryptedBackup(f.source,f.snapshot,{passphrase});
  assert.throws(()=>createEncryptedBackup(f.source,f.snapshot,{passphrase}),/must not exist/);
  chmodSync(f.snapshot,0o644);
  assert.throws(()=>isolatedRestoreDrill(f.snapshot,{passphrase}),/unsafe private file/);
 }finally{f.close();}
});
