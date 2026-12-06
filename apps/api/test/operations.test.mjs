import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync,writeFileSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {DistributedLimiter} from '../src/distributed-limiter.mjs';
import {RecoveryStorage} from '../src/storage.mjs';
import {backupDatabase,verifyDatabase} from '../../../scripts/ops-backup.mjs';
import {pruneExpiredCredentials} from '../../../scripts/ops-maintenance.mjs';
import {deploymentConfig,createOperationsServer,redactedRoute} from '../src/operations-server.mjs';
import {checkTestnetProvider} from '../src/provider-health.mjs';
import {PASSPHRASE} from '../../../packages/core/src/index.ts';

const temp=fn=>{const root=mkdtempSync(join(tmpdir(),'ops35-'));try{return fn(root);}finally{rmSync(root,{recursive:true,force:true});}};
const secret='A'.repeat(48);
const config=root=>({RECLAIM_DEPLOYMENT:'tls-proxy',RECLAIM_ORIGIN:'https://recover.example.org',RECLAIM_DB_PATH:join(root,'data.db'),RECLAIM_LIMIT_DB_PATH:join(root,'rate.db'),RECLAIM_PROXY_PEERS:'127.0.0.1',RECLAIM_PROXY_SHARED_SECRET:secret});

test('explicit secure deployment refuses public bypass and missing trusted proxy settings',()=>temp(root=>{
 const env=config(root);
 assert.equal(deploymentConfig(env).origin,'https://recover.example.org');
 assert.throws(()=>deploymentConfig({...env,RECLAIM_ORIGIN:'http://recover.example.org'}),/HTTPS/);
 assert.throws(()=>deploymentConfig({...env,RECLAIM_DEPLOYMENT:''}),/Explicit/);
 assert.throws(()=>deploymentConfig({...env,RECLAIM_PROXY_PEERS:'0.0.0.0'}),/loopback/);
 assert.throws(()=>deploymentConfig({...env,RECLAIM_PROXY_SHARED_SECRET:'bad'}),/secret/);
 assert.throws(()=>deploymentConfig({...env,RECLAIM_LIMIT_DB_PATH:env.RECLAIM_DB_PATH}),/Separate/);
}));

test('shared limiter spans instances, resets windows and refuses database contention',()=>temp(root=>{
 let time=1000;
 const file=join(root,'rate.db'),a=new DistributedLimiter(file,{now:()=>time}),b=new DistributedLimiter(file,{now:()=>time});
 try{
  assert.equal(a.check('endpoint','wallet-A',2,60_000),true);
  assert.equal(b.check('endpoint','wallet-A',2,60_000),true);
  assert.equal(a.check('endpoint','wallet-A',2,60_000),false);
  assert.equal(b.check('endpoint','wallet-B',2,60_000),true);
  a.db.exec('BEGIN IMMEDIATE');
  assert.equal(b.check('endpoint','wallet-X',2,60_000),false,'lock errors must fail closed');
  a.db.exec('ROLLBACK');
  time+=60_001;
  assert.equal(b.check('endpoint','wallet-A',2,60_000),true);
 }finally{a.close();b.close();}
}));

test('database backup survives restart and restores verified records',()=>temp(root=>{
 const source=join(root,'data.db'),destination=join(root,'backup.db');
 const db=new RecoveryStorage(source);
 db.issueChallenge({network:'testnet',account:'wallet',nonce:'a'.repeat(64),expiresAt:1900000000});
 db.close();
 assert.equal((statSync(source).mode&0o077),0);
 backupDatabase(source,destination);
 assert.equal(verifyDatabase(destination),true);
 const restored=new RecoveryStorage(destination);
 try{assert.equal(restored.db.prepare('SELECT count(*) n FROM wallet_challenges').get().n,1);}
 finally{restored.close();}
 assert.throws(()=>backupDatabase(source,destination),/overwrite/);
 chmodSync(destination,0o644);
 assert.throws(()=>verifyDatabase(destination),/permissions/);
}));

test('operations server rejects untrusted proxy and accepts authenticated health', {timeout:12000},async()=>{
 const root=mkdtempSync(join(tmpdir(),'ops35-http-'));
 const cfg=deploymentConfig(config(root));
 const ops=createOperationsServer(cfg);
 try{
  await new Promise(resolve=>ops.server.listen(0,'127.0.0.1',resolve));
  const address='http://127.0.0.1:'+ops.server.address().port;
  const raw=await fetch(address+'/health');assert.equal(raw.status,403);
  const headers={host:'recover.example.org','x-forwarded-proto':'https','x-forwarded-host':'recover.example.org','x-reclaim-proxy-secret':secret,'x-reclaim-client-ip':'203.0.113.40'};
  const ok=await fetch(address+'/health',{headers});
  assert.equal(ok.status,200);
  const missingClientIp=await fetch(address+'/health',{headers:{...headers,'x-reclaim-client-ip':''}});
  assert.equal(missingClientIp.status,403);
  assert.equal(ok.headers.get('strict-transport-security')?.includes('max-age'),true);
  const stress=await Promise.all(Array.from({length:25},()=>fetch(address+'/v2/challenges',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({network:'testnet',account:'not-a-stellar-account'})})));
  assert.equal(stress.every(r=>[400,429].includes(r.status)),true);
  assert.equal(stress.some(r=>r.status===429),true);
  const bad=await fetch(address+'/health',{headers:{...headers,'x-forwarded-proto':'http'}});
  assert.equal(bad.status,403);
 }finally{await ops.close();rmSync(root,{recursive:true,force:true});}
});

test('retention only purges expired credentials and preserves signed recovery evidence',()=>temp(root=>{
 const filename=join(root,'data.db'),db=new RecoveryStorage(filename);
 db.issueChallenge({network:'testnet',account:'old',nonce:'c'.repeat(64),expiresAt:1000});
 db.issueChallenge({network:'testnet',account:'current',nonce:'d'.repeat(64),expiresAt:100000});
 db.db.exec('CREATE TABLE api_sessions(token_hash TEXT PRIMARY KEY,account TEXT,network TEXT,origin TEXT,expires_at INTEGER)');
 db.db.prepare('INSERT INTO api_sessions VALUES(?,?,?,?,?)').run('a'.repeat(64),'old','testnet','example',1000);
 db.db.prepare('INSERT INTO api_sessions VALUES(?,?,?,?,?)').run('b'.repeat(64),'new','testnet','example',100000);
 db.close();
 assert.deepEqual(pruneExpiredCredentials(filename,{now:10000,graceSeconds:1000}),{challenges:1,sessions:1});
 const after=new RecoveryStorage(filename);
 try{
  assert.equal(after.db.prepare('SELECT count(*) AS n FROM wallet_challenges').get().n,1);
  assert.equal(after.db.prepare('SELECT count(*) AS n FROM api_sessions').get().n,1);
 }finally{after.close();}
}));

test('shared limiter is atomic across independent worker processes',()=>temp(root=>{
 const file=join(root,'cross-process.db');
 const moduleUrl=new URL('../src/distributed-limiter.mjs',import.meta.url).href;
 const code="import {DistributedLimiter} from "+JSON.stringify(moduleUrl)+";const db=new DistributedLimiter("+JSON.stringify(file)+",{now:()=>1000});process.stdout.write(String(db.check('worker','shared',1,60000)));db.close();";
 const args=['--experimental-strip-types','--input-type=module','-e',code];
 assert.equal(execFileSync(process.execPath,args,{encoding:'utf8'}),'true');
 assert.equal(execFileSync(process.execPath,args,{encoding:'utf8'}),'false');
}));

test('provider health probe verifies Testnet passphrase and fails closed on outages',async()=>{
 const url='https://horizon-testnet.example/';
 await assert.rejects(()=>checkTestnetProvider({url:'http://internal.example/'}),/HTTPS/);
 const good=await checkTestnetProvider({url,fetcher:async()=>new Response(JSON.stringify({network_passphrase:PASSPHRASE.testnet,horizon_version:'x'}),{status:200})});
 assert.equal(good.healthy,true);
 const wrong=await checkTestnetProvider({url,fetcher:async()=>new Response(JSON.stringify({network_passphrase:'Public Global Stellar Network ; September 2015',horizon_version:'x'}),{status:200})});
 assert.equal(wrong.healthy,false);
 assert.equal(wrong.reason,'network_mismatch');
 const offline=await checkTestnetProvider({url,fetcher:async()=>{throw Error('private upstream details');}});
 assert.deepEqual({...offline,durationMs:0},{healthy:false,network:'testnet',durationMs:0,reason:'provider_unavailable'});
}));

test('request traces never include arbitrary paths or on-chain receipt digests',()=>{
 assert.equal(redactedRoute('/health'),'/health');
 assert.equal(redactedRoute('/v2/receipts/'+'f'.repeat(64)),'/v2/receipts/:digest');
 assert.equal(redactedRoute('/user-wallet-GSECRET123'),'other');
 assert.equal(redactedRoute('/v2/receipts/private-account'),'other');
});
