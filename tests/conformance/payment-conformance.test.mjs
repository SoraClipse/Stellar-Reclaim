import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {StellarLedgerClient,LedgerError} from '../../packages/ledger/src/client.ts';
import {normalizePayment} from '../../packages/ledger/src/normalize.ts';

const manifest=JSON.parse(readFileSync(new URL('../fixtures/ledger/manifest.json',import.meta.url),'utf8'));
const passphrases={testnet:'Test SDF Network ; September 2015',public:'Public Global Stellar Network ; September 2015'};
const ids=new Set();
const names=new Set(Object.keys(manifest.accounts));
assert.equal(manifest.schemaVersion,1);
assert.equal(manifest.provenance.kind,'synthetic');
assert.equal(manifest.provenance.containsSecrets,false);
assert.equal(manifest.provenance.containsRealTransactions,false);
assert(manifest.cases.length>=10);

function expand(value) {
 if(typeof value==='string' && names.has(value))return manifest.accounts[value];
 if(Array.isArray(value))return value.map(expand);
 if(value && typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,expand(v)]));
 return value;
}
function mockFetch(routes) {
 return async url=>{
  const parsed=new URL(url);
  const key=parsed.pathname+parsed.search;
  const payload=routes[key];
  if(payload===undefined)return new Response('{}',{status:404,headers:{'content-type':'application/json'}});
  return new Response(JSON.stringify(payload),{status:200,headers:{'content-type':'application/json'}});
 };
}
function caseRoutes(c) {
 const hash=c.hash;
 const operations=c.operations.map((operation,index)=>({
  transaction_hash:hash,transaction_successful:true,paging_token:String(100+index),
  ...expand(operation)
 }));
 return {
  '/':{network_passphrase:c.networkPassphrase??passphrases[c.network]},
  [`/transactions/${hash}`]:{
   hash,successful:true,ledger:42,operation_count:operations.length,
   source_account:manifest.accounts.source,...expand(c.transactionOverrides??{})
  },
  [`/transactions/${hash}/operations?limit=100`]:{_embedded:{records:operations}}
 };
}
for(const c of manifest.cases){
 assert(!ids.has(c.id),`duplicate fixture id: ${c.id}`);
 ids.add(c.id);
 test(`ledger fixture conformance: ${c.id}`,async()=>{
  assert.match(c.hash,/^[0-9a-f]{64}$/);
  assert(['testnet','public'].includes(c.network));
  assert(c.operations.length>=1);
  const requests=[];
  const transport=mockFetch(caseRoutes(c));
  const client=new StellarLedgerClient(c.network,async(url,options)=>{
   requests.push({url,options});
   return transport(url,options);
  },1);
  const execute=async()=>{
   const lookup=await client.lookup(c.hash);
   if(c.expected.index===undefined)return lookup;
   return normalizePayment(lookup,c.expected.index);
  };
  if(c.expected.error){
   await assert.rejects(execute(),error=>error instanceof LedgerError && error.kind===c.expected.error);
  }else{
   const result=await execute();
   assert.equal(result.network,c.network);
   assert.equal(result.transactionHash,c.hash);
   assert.equal(result.operationIndex,c.expected.index);
   if(c.expected.amount)assert.equal(result.amount,c.expected.amount);
   assert.equal(result.stroops,c.expected.stroops);
   assert.deepEqual(result.asset,expand(c.expected.asset));
   if(c.expected.destination)assert.equal(result.destination,expand(c.expected.destination));
   if(c.expected.sendAmount)assert.equal(result.sendAmount,c.expected.sendAmount);
   if(c.expected.sendAsset)assert.deepEqual(result.sendAsset,expand(c.expected.sendAsset));
  }
  assert(requests.length<=3,'offline fixture lookup must be bounded');
  for(const req of requests){
   assert.equal(new URL(req.url).hostname,c.network==='testnet'?'horizon-testnet.stellar.org':'horizon.stellar.org');
   assert.equal(req.options.redirect,'error');
  }
 });
}
