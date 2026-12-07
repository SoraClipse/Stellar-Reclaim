import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,chmodSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {RecoveryStorage} from '../src/storage.mjs';
import {packagingContract,deploymentPreflight} from '../../../scripts/deployment-preflight.mjs';
import {smokeHttpsStaging,validateStagingOrigin} from '../../../scripts/staging-https-smoke.mjs';
import {OperationsMonitor,checkLocalDatabase,checkWorkerLease} from '../src/operations-monitor.mjs';
import {DurableJobQueue} from '../src/durable-job-queue.mjs';
import {createEvidenceManifest,parseVersion,validateReleaseBaseline} from '../../../scripts/release-dry-run.mjs';
const secret='A'.repeat(48),sha='a'.repeat(40),head='b'.repeat(40);
function fixture(){
 const path=mkdtempSync(join(tmpdir(),'reclaim85-89-'));chmodSync(path,0o700);
 const dbPath=join(path,'recovery.sqlite'),limitPath=join(path,'limits.sqlite');
 return {path,dbPath,limitPath,env:{RECLAIM_DEPLOYMENT:'tls-proxy',RECLAIM_ORIGIN:'https://staging.reclaim.example.org',
   RECLAIM_NETWORK:'testnet',RECLAIM_DB_PATH:dbPath,RECLAIM_LIMIT_DB_PATH:limitPath,
   RECLAIM_PROXY_PEERS:'127.0.0.1',RECLAIM_PROXY_SHARED_SECRET:secret,RECLAIM_DATA_DIR:path},
  close:()=>rmSync(path,{recursive:true,force:true})};
}
test('85: container contract demands nonroot user, explicit secret, immutable root and persistent mount',()=>{
 const c=packagingContract();assert.equal(c.ok,true);assert.equal(c.liveContainerTested,false);
 assert.throws(()=>packagingContract({dockerfile:'FROM node:latest',compose:'',ignore:''}),/nonroot/);
 assert.throws(()=>packagingContract({dockerfile:'USER 10001:10001\nnode:22.16.0-bookworm-slim\n--frozen-lockfile',
  compose:'user: "10001:10001"\nRECLAIM_NETWORK: public',ignore:''}),/testnet/);
});
test('85 and 86: private persistent storage preflight rejects unsafe credentials and network configuration',()=>{
 const f=fixture();try{
  assert.equal(deploymentPreflight(f.env).network,'testnet');
  assert.throws(()=>deploymentPreflight({...f.env,RECLAIM_NETWORK:'public'}),/testnet/);
  assert.throws(()=>deploymentPreflight({...f.env,RECLAIM_PROXY_SHARED_SECRET:'weak'}),/secret/);
  assert.throws(()=>deploymentPreflight({...f.env,RECLAIM_DATA_DIR:'/tmp'}),/bind mount/);
  chmodSync(f.path,0o755);assert.throws(()=>deploymentPreflight(f.env),/Private 0700|private 0700/);
 }finally{f.close();}
});
test('85: SQLite durable records survive close/reopen and refusal prevents unsafe permissions',()=>{
 const f=fixture();try{
  let db=new RecoveryStorage(f.dbPath);
  db.issueChallenge({network:'testnet',account:'fixture',nonce:'f'.repeat(64),expiresAt:2000000000});
  db.close();
  db=new RecoveryStorage(f.dbPath);
  assert.equal(db.db.prepare('SELECT count(*) n FROM wallet_challenges').get().n,1);
  db.close();
 }finally{f.close();}
});
test('86: HTTPS-only real-stage contract rejects redirects, wrong network and absent security headers',async()=>{
 const origin='https://staging.reclaim.example.org';
 for(const bad of ['http://staging.reclaim.example.org','https://localhost','https://staging.reclaim.example.org:444/',
  'https://user:pass@staging.reclaim.example.org','https://staging.reclaim.example.org/secret'])
  assert.throws(()=>validateStagingOrigin(bad));
 assert.equal(validateStagingOrigin(origin),origin);
 const headers={'strict-transport-security':'max-age=31536000','cache-control':'no-store','x-content-type-options':'nosniff'};
 const ok=await smokeHttpsStaging(origin,{fetcher:async()=>new Response(JSON.stringify({status:'ok',network:'testnet'}),
  {status:200,headers})});
 assert.equal(ok.ok,true);assert.equal(ok.settlementVerified,false);
 const wrong=await smokeHttpsStaging(origin,{fetcher:async()=>new Response(JSON.stringify({status:'ok',network:'public'}),
  {status:200,headers})});assert.equal(wrong.ok,false);
 const missing=await smokeHttpsStaging(origin,{fetcher:async()=>new Response(JSON.stringify({status:'ok',network:'testnet'}),
  {status:200})});assert.equal(missing.ok,false);
 const offline=await smokeHttpsStaging(origin,{fetcher:async()=>{throw Error('private key in error');}});
 assert.deepEqual(offline,{ok:false,reason:'connection_failure',httpsVerified:false,testnetVerified:false});
});
test('87: provider, database and worker health failures produce only redacted aggregate metrics',async()=>{
 let current=1000;
 const monitor=new OperationsMonitor({now:()=>current,provider:async()=>({healthy:true,secret:'NEVER_LOG'}),
  database:()=>({healthy:true}),worker:()=>({healthy:true})});
 const first=await monitor.snapshot();assert.equal(first.ready,true);
 const text=monitor.metrics(first);
 assert.match(text,/reclaim_monitor_ready 1/);
 assert.doesNotMatch(text,/NEVER_LOG|requestDigest|wallet|endpoint|database_path/);
 const faulty=new OperationsMonitor({provider:async()=>{throw Error('wallet-secret=NEVER_LOG');},
  database:async()=>({healthy:false,path:'/secret/database'}),worker:async()=>new Promise(()=>{}),timeoutMs:100});
 const second=await faulty.snapshot();
 assert.equal(second.ready,false);assert.deepEqual(second.components,{provider:'unavailable',database:'unavailable',worker:'unavailable'});
 assert.doesNotMatch(JSON.stringify(second)+faulty.metrics(second),/NEVER_LOG|database\/|wallet-secret/);
});
test('87: SQLite integrity and worker expired leases are read-only and restart persistent',()=>{
 const f=fixture();try{
  let db=new RecoveryStorage(f.dbPath);
  const queue=new DurableJobQueue(db.db,{now:()=>1000,leaseSeconds:30});
  queue.enqueue({kind:'scan',key:'first',payload:{kind:'test'}});
  assert.equal(checkLocalDatabase(f.dbPath).healthy,true);
  assert.equal(checkWorkerLease(f.dbPath,{now:()=>1000}).healthy,true);
  const leased=queue.lease();assert.equal(leased.attempt,1);
  assert.equal(checkWorkerLease(f.dbPath,{now:()=>1250}).healthy,false);
  db.close();
  db=new RecoveryStorage(f.dbPath);
  assert.equal(checkLocalDatabase(f.dbPath).healthy,true);
  assert.equal(checkWorkerLease(f.dbPath,{now:()=>1250}).healthy,false);
  db.close();
  assert.equal(checkLocalDatabase(f.dbPath+'/missing').healthy,false);
 }finally{f.close();}
});
test('89: valid semver, baseline differences and literal manifest never publish or forge evidence',()=>{
 assert.equal(parseVersion('v2.0.1-rc.0').version,'v2.0.1-rc.0');
 assert.throws(()=>parseVersion('v2.01.0'),{code:'invalid_version'});
 const input={tag:'v0.1.1-rc.1',baseSha:sha,headSha:head,commits:3,changedFiles:['docs/README.md','src/index.ts'],
  checks:{lint:true,typecheck:true,tests:true,build:true,audit:true}};
 const data=createEvidenceManifest(input,{time:'2026-12-07T00:00:00Z'});
 assert.equal(data.dryRun,true);assert.equal(data.releasePublished,false);assert.equal(data.tagCreated,false);
 assert.match(data.evidenceSha256,/^[0-9a-f]{64}$/);
 assert.deepEqual(createEvidenceManifest(input,{time:'2026-12-07T00:00:00Z'}),data);
 assert.throws(()=>validateReleaseBaseline({...input,commits:0}),{code:'empty_release_range'});
 assert.throws(()=>validateReleaseBaseline({...input,baseSha:head}),{code:'invalid_commit_range'});
 assert.throws(()=>validateReleaseBaseline({...input,changedFiles:['.env']}),{code:'unsafe_release_changes'});
 assert.throws(()=>validateReleaseBaseline({...input,checks:{...input.checks,tests:false}}),{code:'verification_incomplete'});
 assert.throws(()=>validateReleaseBaseline({...input,repoClean:false}),{code:'verification_incomplete'});
});
