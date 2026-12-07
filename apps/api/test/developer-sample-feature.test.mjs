import test from 'node:test';
import assert from 'node:assert/strict';
import {runExample,createMockEnvironment} from '../../../examples/recovery-sdk/mock-demo.mjs';
test('isolated SDK v1 example completes authentication and consent without real payments',async()=>{
 const result=await runExample();
 assert.equal(result.sdkVersion,1);
 assert.equal(result.mocked,true);
 assert.equal(result.network,'testnet');
 assert.equal(result.requests,1);
 assert.equal(result.consent,'accept');
 assert.equal(result.refundVerified,false);
 assert.equal(result.requiresSeparatePayment,true);
 assert.deepEqual(result.paths,['/v2/challenges','/v2/auth','/v2/inbox','/v2/decisions']);
});
test('mock wallet refuses duplicate decisions and never exposes private credentials in transport',async()=>{
 const f=createMockEnvironment(),requests=await f.sdk.inbox();
 await f.sdk.decide(requests[0],'accept');
 await assert.rejects(()=>f.sdk.decide(requests[0],'accept'),{code:'replayed'});
 assert.equal(f.calls.length,4);
 assert.deepEqual(Object.keys(f.calls[0]).sort(),['method','path']);
});
