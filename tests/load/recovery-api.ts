/** Opt-in, in-process Testnet API load benchmark. NEVER calls a public RPC.
 * Uses real secure-service request handling, SQLite, SEP-53 auth and
 * an injected deterministic fake ledger provider. No HTTP port is opened.
 */
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {createSecureService} from '../../apps/api/src/secure-service.mjs';
import {requestSigningBytes} from '../../packages/protocol/src/request.ts';
import {LedgerError} from '../../packages/ledger/src/client.ts';
import {runBoundedPool,summarize} from './metrics.ts';

const ORIGIN='http://127.0.0.1:8787';
const NOW=1770000000;
const hex=n=>n.toString(16).padStart(64,'0');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function actor(){
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const publicBytes=publicKey.export({format:'der',type:'spki'}).subarray(-32);
 const data=Buffer.concat([Buffer.from([48]),publicBytes]);
 let crc=0;
 for(const byte of data){crc^=byte<<8;for(let k=0;k<8;k++)crc=crc&32768?((crc<<1)^4129)&65535:(crc<<1)&65535;}
 const bytes=Buffer.concat([data,Buffer.from([crc&255,crc>>8])]);
 let out='',bits=0,value=0;
 for(const byte of bytes){value=(value<<8)|byte;bits+=8;while(bits>=5){bits-=5;out+='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[(value>>>bits)&31];}}
 if(bits)out+='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[(value<<(5-bits))&31];
 return {account:out,privateKey};
}
function sep53(message,key){
 const digest=createHash('sha256').update(Buffer.concat([Buffer.from('Stellar Signed Message:\n'),Buffer.from(message)])).digest();
 return sign(null,digest,key).toString('base64');
}
async function call(service,method,path,body,token){
 const response=await service.handle(new Request(ORIGIN+path,{
  method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},
  ...(body?{body:JSON.stringify(body)}:{})
 }));
 return {status:response.status,data:await response.json()};
}
async function login(service,who){
 const challenge=await call(service,'POST','/v2/challenges',{account:who.account,network:'testnet'});
 if(challenge.status!==200)throw Error('Fixture challenge failed: '+challenge.status);
 const signature=sep53(challenge.data.message,who.privateKey);
 const verified=await call(service,'POST','/v2/auth',{challenge:challenge.data.challenge,signature});
 if(verified.status!==200)throw Error('Fixture wallet login failed: '+verified.status);
 return verified.data.token;
}
function signedRequest(from,to,i){
 const transactionHash=hex(i+1);
 const request={version:1,domain:ORIGIN,network:'testnet',transactionHash,operationIndex:0,
  originalSender:from.account,recipient:to.account,asset:{type:'native'},originalAmount:'10',
  requestedAmount:'4',returnDestination:from.account,nonce:hex(i+1001),issuedAt:NOW,expiresAt:NOW+3600};
 return {request,signature:sep53(requestSigningBytes(request),from.privateKey)};
}
function payment(request){
 return {network:'testnet',transaction:{
  hash:request.transactionHash,successful:true,ledger:5,operation_count:1,source_account:request.originalSender
 },operations:[{type:'payment',transaction_hash:request.transactionHash,transaction_successful:true,
  from:request.originalSender,to:request.recipient,amount:'10',asset_type:'native'}]};
}
function validateOptions(options){
 const lookups=options.lookups??16,inbox=options.inbox??16,concurrency=options.concurrency??4,delayMs=options.delayMs??2;
 if(!Number.isSafeInteger(lookups)||lookups<1||lookups>32||
   !Number.isSafeInteger(inbox)||inbox<1||inbox>24||
   !Number.isSafeInteger(concurrency)||concurrency<1||concurrency>8||
   !Number.isSafeInteger(delayMs)||delayMs<0||delayMs>100||
   lookups+inbox>80)throw new RangeError('Benchmark is deliberately limited to 32 ledger lookups, 24 inbox reads, 8 workers and <=100 ms fake RPC delay');
 return {lookups,inbox,concurrency,delayMs};
}
/** Public benchmark entry point. Every run uses a unique local SQLite file and mock provider. */
export async function runScenario(input={}){
 const config=validateOptions(input),outage=input.outage===true;
 const dir=mkdtempSync(join(tmpdir(),'stellar-reclaim-load-')),dbPath=join(dir,'fixture.sqlite');
 const senders=Array.from({length:4},actor),recipient=actor();
 const transactions=new Map();
 let rpcDown=false,lookupCalls=0,service;
 try{
  service=createSecureService({dbPath,origin:ORIGIN,network:'testnet',now:()=>NOW,
   ledgerFactory:()=>({lookup:async hash=>{
    lookupCalls++;
    await pause(config.delayMs);
    if(rpcDown)throw new LedgerError('unavailable','Injected fake RPC outage');
    const found=transactions.get(hash);
    if(!found)throw new LedgerError('not_found','Unknown fixture transaction');
    return found;
   }})});
  const senderTokens=[];
  for(const sender of senders)senderTokens.push(await login(service,sender));
  const recipientToken=await login(service,recipient);
  // Seed one authorized request before injecting outage: the inbox should still
  // respond with real persisted data independently of the unavailable ledger.
  const seeded=signedRequest(senders[0],recipient,5000);
  transactions.set(seeded.request.transactionHash,payment(seeded.request));
  const initial=await call(service,'POST','/v2/requests',seeded,senderTokens[0]);
  if(initial.status!==201)throw Error('Fixture seed failed: '+initial.status+' '+JSON.stringify(initial.data));

  rpcDown=outage;
  const jobs=[];
  for(let i=0;i<config.lookups;i++){
   const from=senders[i%senders.length],token=senderTokens[i%senders.length];
   const signed=signedRequest(from,recipient,i);
   transactions.set(signed.request.transactionHash,payment(signed.request));
   jobs.push(async()=>{
    const start=performance.now();
    const res=await call(service,'POST','/v2/requests',signed,token);
    const ms=performance.now()-start;
    if(res.status!==(outage?503:201))throw Error('Unexpected lookup status '+res.status+': '+JSON.stringify(res.data));
    if(outage&&res.data.error!=='ledger_unavailable')throw Error('Unsafe outage response');
    if(!outage&&typeof res.data.digest!=='string')throw Error('Missing verified digest');
    return {kind:'lookup',ms,status:res.status};
   });
  }
  for(let i=0;i<config.inbox;i++)jobs.push(async()=>{
   const start=performance.now();
   const res=await call(service,'GET','/v2/inbox',null,recipientToken);
   const ms=performance.now()-start;
   if(res.status!==200||!Array.isArray(res.data.requests)||res.data.requests.length<1)
    throw Error('Inbox failed to isolate ledger outage: '+res.status);
   return {kind:'inbox',ms,status:res.status};
  });
  // Interleave lookup and inbox jobs, so outage isolation is actually tested
  // during the concurrent failure interval, not after it.
  const lookupJobs=jobs.slice(0,config.lookups),inboxJobs=jobs.slice(config.lookups);
  const mixed=[];
  while(lookupJobs.length||inboxJobs.length){
   if(lookupJobs.length)mixed.push(lookupJobs.shift());
   if(inboxJobs.length)mixed.push(inboxJobs.shift());
  }
  const started=performance.now();
  const queue=await runBoundedPool(mixed,config.concurrency);
  const wallMs=performance.now()-started;
  const results=queue.results;
  const look=results.filter(r=>r.kind==='lookup');
  const reads=results.filter(r=>r.kind==='inbox');
  if(queue.active!==0||queue.pending!==0||queue.maxInFlight>config.concurrency||
     lookupCalls!==config.lookups+1)throw Error('Queue or fake-ledger accounting inconsistent');
  return {mode:outage?'rpc_outage':'healthy',config,lookup:summarize(look.map(r=>r.ms)),
   inbox:summarize(reads.map(r=>r.ms)),lookupStatus:outage?503:201,inboxStatus:200,
   fakeProviderCalls:lookupCalls,maxInFlight:queue.maxInFlight,maxQueued:queue.maxQueued,
   completed:queue.completed,pending:queue.pending,wallMs:Number(wallMs.toFixed(3)),
   throughputPerSec:Number((results.length*1000/wallMs).toFixed(2)),publicRpcCalls:0};
 }finally{
  if(service)service.close();
  rmSync(dir,{recursive:true,force:true});
 }
}
/** These are example local-development guardrails, not measured production SLOs. */
export const LOCAL_THRESHOLDS={healthyLookupP95Ms:500,healthyInboxP95Ms:250,
 outageLookupP95Ms:500,outageInboxP95Ms:250};
export function evaluateThresholds(healthy,outage,limits=LOCAL_THRESHOLDS){
 return {
  healthyLookup:healthy.lookup.p95Ms<=limits.healthyLookupP95Ms,
  healthyInbox:healthy.inbox.p95Ms<=limits.healthyInboxP95Ms,
  outageLookup:outage.lookup.p95Ms<=limits.outageLookupP95Ms,
  outageInbox:outage.inbox.p95Ms<=limits.outageInboxP95Ms,
  isolation:outage.lookupStatus===503&&outage.inboxStatus===200,
  bounded:healthy.maxInFlight<=healthy.config.concurrency&&outage.maxInFlight<=outage.config.concurrency&&
    healthy.pending===0&&outage.pending===0&&healthy.publicRpcCalls===0&&outage.publicRpcCalls===0
 };
}
export async function runSuite(config={}){
 const healthy=await runScenario({...config,outage:false});
 const outage=await runScenario({...config,outage:true});
 const evaluation=evaluateThresholds(healthy,outage);
 return {benchmark:'stellar-reclaim-local-fake-ledger',healthy,outage,thresholds:LOCAL_THRESHOLDS,
  evaluation,passed:Object.values(evaluation).every(Boolean)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const result=await runSuite({
   lookups:process.env.RECLAIM_LOAD_LOOKUPS===undefined?undefined:Number(process.env.RECLAIM_LOAD_LOOKUPS),
   inbox:process.env.RECLAIM_LOAD_INBOX===undefined?undefined:Number(process.env.RECLAIM_LOAD_INBOX),
   concurrency:process.env.RECLAIM_LOAD_CONCURRENCY===undefined?undefined:Number(process.env.RECLAIM_LOAD_CONCURRENCY),
   delayMs:process.env.RECLAIM_LOAD_DELAY_MS===undefined?undefined:Number(process.env.RECLAIM_LOAD_DELAY_MS)
  });
  console.log(JSON.stringify(result,null,2));
  if(process.env.RECLAIM_LOAD_ENFORCE==='1'&&!result.passed)process.exitCode=1;
 }catch(error){console.error('Bounded local benchmark failed:',error.message);process.exitCode=1;}
}
