import test from 'node:test';
import assert from 'node:assert/strict';
import {percentile,summarize,runBoundedPool} from './metrics.ts';
import {runScenario,runSuite,evaluateThresholds} from './recovery-api.ts';

test('nearest-rank p50/p95 and empty or invalid timing inputs',()=>{
 assert.equal(percentile([10,1,5,3],0.5),3);
 assert.equal(percentile([10,1,5,3],0.95),10);
 assert.equal(percentile([],0.95),null);
 assert.deepEqual(summarize([1,2,3,4,5]),{count:5,p50Ms:3,p95Ms:5,maxMs:5});
 assert.throws(()=>percentile([1,-1],0.95),TypeError);
 assert.throws(()=>percentile([1],2),TypeError);
});

test('bounded queue never exceeds concurrency and drains completely',async()=>{
 let active=0,peak=0;
 const jobs=Array.from({length:8},(_,i)=>async()=>{
  active++;peak=Math.max(active,peak);
  try{await new Promise(resolve=>setTimeout(resolve,2));return i;}
  finally{active--;}
 });
 const result=await runBoundedPool(jobs,2);
 assert.equal(peak,2);
 assert.equal(result.maxInFlight,2);
 assert.equal(result.maxQueued,8);
 assert.equal(result.completed,8);
 assert.equal(result.pending,0);
 assert.equal(result.active,0);
 assert.deepEqual(result.results,[0,1,2,3,4,5,6,7]);
 await assert.rejects(()=>runBoundedPool(Array.from({length:81},()=>async()=>1),2),TypeError);
 await assert.rejects(()=>runBoundedPool([async()=>1],9),TypeError);
});

test('healthy local fake ledger serves signed payment requests and authenticated inbox',async()=>{
 const result=await runScenario({lookups:4,inbox:4,concurrency:2,delayMs:1});
 assert.equal(result.mode,'healthy');
 assert.equal(result.lookup.count,4);
 assert.equal(result.lookupStatus,201);
 assert.equal(result.inboxStatus,200);
 assert.equal(result.inbox.count,4);
 assert.equal(result.completed,8);
 assert.equal(result.pending,0);
 assert.equal(result.fakeProviderCalls,5);
 assert.equal(result.publicRpcCalls,0);
 assert.ok(result.maxInFlight<=2);
 assert.ok(result.lookup.p95Ms>=0);
});

test('outage scenario returns 503 for all fake ledger lookups while inbox stays available',async()=>{
 const result=await runScenario({lookups:4,inbox:4,concurrency:2,delayMs:2,outage:true});
 assert.equal(result.mode,'rpc_outage');
 assert.equal(result.lookupStatus,503);
 assert.equal(result.inboxStatus,200);
 assert.equal(result.completed,8);
 assert.equal(result.fakeProviderCalls,5);
 assert.equal(result.publicRpcCalls,0);
 assert.equal(result.pending,0);
 assert.ok(result.maxInFlight<=2);
});

test('configuration fails closed and threshold evaluation is explicit',async()=>{
 await assert.rejects(()=>runScenario({lookups:1000,inbox:2}),RangeError);
 await assert.rejects(()=>runScenario({lookups:1,inbox:1,concurrency:50}),RangeError);
 await assert.rejects(()=>runScenario({lookups:1,inbox:1,delayMs:10000}),RangeError);
 const sample={config:{concurrency:2},lookup:{p95Ms:2},inbox:{p95Ms:3},maxInFlight:2,pending:0,publicRpcCalls:0,lookupStatus:201,inboxStatus:200};
 const outage={...sample,lookupStatus:503};
 assert.ok(Object.values(evaluateThresholds(sample,outage)).every(Boolean));
 assert.equal(evaluateThresholds({...sample,inbox:{p95Ms:1000}},outage).healthyInbox,false);
});

test('one CLI-equivalent suite reports baseline, outage and bounded queue health',async()=>{
 const report=await runSuite({lookups:2,inbox:2,concurrency:2,delayMs:1});
 assert.equal(report.healthy.lookupStatus,201);
 assert.equal(report.outage.lookupStatus,503);
 assert.equal(report.evaluation.isolation,true);
 assert.equal(report.evaluation.bounded,true);
 assert.equal(report.benchmark,'stellar-reclaim-local-fake-ledger');
});
