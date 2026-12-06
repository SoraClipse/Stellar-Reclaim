/** Deterministic, dependency-free bounded concurrency and latency math.
 * Only the explicit local fixture imports and calls this helper.
 */
export function percentile(samples,part){
 if(!Array.isArray(samples)||!Number.isFinite(part)||part<0||part>1)throw new TypeError('Invalid percentile input');
 if(!samples.length)return null;
 if(samples.some(v=>!Number.isFinite(v)||v<0))throw new TypeError('Invalid latency sample');
 const values=[...samples].sort((a,b)=>a-b);
 return Number(values[Math.max(0,Math.ceil(part*values.length)-1)].toFixed(3));
}
export function summarize(samples){
 return {count:samples.length,p50Ms:percentile(samples,0.5),p95Ms:percentile(samples,0.95),
  maxMs:percentile(samples,1)};
}
export async function runBoundedPool(jobs,concurrency){
 if(!Array.isArray(jobs)||jobs.length<1||jobs.length>80||!Number.isSafeInteger(concurrency)||
    concurrency<1||concurrency>8)throw new TypeError('Benchmark limits exceeded');
 let next=0,active=0,completed=0,peak=0,firstError=null;
 const results=new Array(jobs.length);
 const run=async()=>{
  while(!firstError&&next<jobs.length){
   const index=next++;
   active++;peak=Math.max(peak,active);
   try{results[index]=await jobs[index]();completed++;}
   catch(error){firstError??=error;}
   finally{active--;}
  }
 };
 await Promise.all(Array.from({length:Math.min(concurrency,jobs.length)},run));
 // Even on failure, all in-flight requests have settled before callers close SQLite.
 if(firstError)throw firstError;
 return {results,maxInFlight:peak,maxQueued:jobs.length,completed,pending:jobs.length-completed,active};
}
