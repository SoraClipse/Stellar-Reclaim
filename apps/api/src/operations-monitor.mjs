/** Issue #87: bounded, read-only operational probes and aggregate metrics.
 * Monitoring is operator-side only. Never expose this without operator authorization.
 */
import {DatabaseSync} from 'node:sqlite';
import {checkTestnetProvider} from './provider-health.mjs';

const MAX_MS=3000;
export class MonitorError extends Error{constructor(code){super(code);this.code=code;}}
function timeout(promise,ms){
 let timer;
 return Promise.race([Promise.resolve().then(()=>promise),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new MonitorError('probe_timeout')),ms);})]).finally(()=>clearTimeout(timer));
}
function normalize(reply){
 if(typeof reply==='boolean')return {healthy:reply};
 if(!reply||typeof reply!=='object'||typeof reply.healthy!=='boolean')throw new MonitorError('invalid_probe');
 return {healthy:reply.healthy};
}
export function checkLocalDatabase(path,{open=filename=>new DatabaseSync(filename,{readOnly:true})}={}){
 if(typeof path!=='string'||!path.startsWith('/')||path===':memory:')return {healthy:false};
 let db;
 try{db=open(path);return {healthy:db.prepare('PRAGMA quick_check').get()?.quick_check==='ok'};}
 catch{return {healthy:false};}
 finally{try{db?.close();}catch{}}
}
export function checkWorkerLease(dbPath,{open=filename=>new DatabaseSync(filename,{readOnly:true}),now=()=>Math.floor(Date.now()/1000),staleAfterSeconds=180}={}){
 if(typeof dbPath!=='string'||!dbPath.startsWith('/')||!Number.isSafeInteger(staleAfterSeconds)||staleAfterSeconds<30||staleAfterSeconds>3600)return {healthy:false};
 let db;
 try{
  db=open(dbPath);
  const table=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='durable_background_jobs'").get();
  if(!table)return {healthy:false};
  const row=db.prepare("SELECT COUNT(*) AS n FROM durable_background_jobs WHERE status='leased' AND lease_until < ?").get(now()-staleAfterSeconds);
  return {healthy:row.n===0};
 }catch{return {healthy:false};}
 finally{try{db?.close();}catch{}}
}
const allowed=new Set(['healthy','degraded','unavailable']);
export class OperationsMonitor{
 constructor({provider,database,worker,now=()=>Date.now(),timeoutMs=1500}={}){
  if(typeof provider!=='function'||typeof database!=='function'||typeof worker!=='function'||typeof now!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>MAX_MS)throw new MonitorError('invalid_monitor_configuration');
  this.probes={provider,database,worker};this.now=now;this.timeoutMs=timeoutMs;this.samples=0;this.failures={provider:0,database:0,worker:0};
 }
 async snapshot(){
  const started=this.now(),statuses={};
  await Promise.all(Object.entries(this.probes).map(async([name,probe])=>{
   try{const result=normalize(await timeout(probe(),this.timeoutMs));statuses[name]=result.healthy?'healthy':'unavailable';}
   catch{statuses[name]='unavailable';}
   if(statuses[name]!=='healthy')this.failures[name]++;
  }));
  this.samples++;
  const healthy=Object.values(statuses).every(x=>x==='healthy');
  return Object.freeze({version:1,network:'testnet',ready:healthy,status:healthy?'healthy':'degraded',
   components:statuses,elapsedMs:Math.max(0,this.now()-started),samples:this.samples,
   failures:{...this.failures},settlementFinalityVerified:false});
 }
 metrics(snapshot){
  if(!snapshot||!allowed.has(snapshot.status)||snapshot.network!=='testnet')throw new MonitorError('invalid_snapshot');
  const lines=['# HELP reclaim_monitor_ready All monitored components healthy (1=true)',
   '# TYPE reclaim_monitor_ready gauge','reclaim_monitor_ready '+(snapshot.ready?1:0),
   '# TYPE reclaim_monitor_samples_total counter','reclaim_monitor_samples_total '+this.samples];
  for(const name of ['provider','database','worker']){
   lines.push('reclaim_component_up{component="'+name+'"} '+(snapshot.components[name]==='healthy'?1:0));
   lines.push('reclaim_component_failures_total{component="'+name+'"} '+this.failures[name]);
  }
  return lines.join('\n')+'\n';
 }
}
export function createTestnetMonitor({horizonUrl,dbPath,workerDbPath=dbPath,fetcher,now}){
 if(typeof horizonUrl!=='string'||!horizonUrl.startsWith('https://')||typeof dbPath!=='string')throw new MonitorError('invalid_monitor_configuration');
 return new OperationsMonitor({now,provider:async()=>checkTestnetProvider({url:horizonUrl,fetcher}),
  database:()=>checkLocalDatabase(dbPath),worker:()=>checkWorkerLease(workerDbPath)});
}
