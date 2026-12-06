import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runReconciliationBatch,HorizonLedgerPageSource} from '../src/reconcile.ts';
import {ReconciliationState} from '../../../apps/api/src/reconciliation-state.mjs';
import {ReconciliationObservations} from '../../../apps/api/src/reconciliation-observations.mjs';
import {runLedgerObserverOnce} from '../../../apps/api/src/reconciliation-runner.mjs';

const H=n=>n.toString(16).padStart(64,'0');
const P=(hash='b'.repeat(64),index=0)=>({network:'testnet',transactionHash:hash,operationIndex:index,type:'payment',source:'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',destination:'GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU',amount:'1',stroops:'10000000',asset:{type:'native'}});
const L=(sequence,payments=[])=>({sequence,hash:H(sequence),previousHash:H(sequence-1),payments});
function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'reclaim-scan-')),path=join(dir,'database.sqlite');
  const open=()=>{
    const db=new DatabaseSync(path);
    db.exec('PRAGMA journal_mode=WAL;PRAGMA busy_timeout=1000;');
    return {db,checkpoints:new ReconciliationState(db),observations:new ReconciliationObservations(db)};
  };
  return {open,path,dispose:()=>rmSync(dir,{recursive:true,force:true})};
}
const process=(f,frames,opts={})=>runReconciliationBatch({source:{readAfter:async()=>({head:12,ledgers:frames})},...f,startLedger:10,now:100,maxLedgers:5,...opts});
const count=db=>db.prepare('SELECT COUNT(*) AS n FROM reconciliation_observations').get().n;

test('persisted checkpoint and operation identities survive process restart without double count',async()=>{
  const f=fixture();try {
    let x=f.open();let result=await process(x,[L(10,[P()]),L(11,[P('c'.repeat(64))])]);
    assert.equal(result.status,'advanced');assert.equal(result.cursor,'11');assert.equal(count(x.db),2);
    x.db.close();x=f.open();
    assert.deepEqual(x.checkpoints.read('testnet'),{cursor:'11',hash:H(11),leaseUntil:null});
    result=await process(x,[L(12,[P('d'.repeat(64))])]);
    assert.equal(result.cursor,'12');assert.equal(count(x.db),3);
    // Simulate operator reinitializing a trusted scan range; the unique keys remain.
    x.db.exec("UPDATE reconciliation_progress SET cursor=NULL,last_hash=NULL");
    result=await process(x,[L(10,[P()]),L(11,[P('c'.repeat(64))])]);
    assert.equal(result.cursor,'11');assert.equal(count(x.db),3);
    x.db.close();
  }finally{f.dispose();}
});

test('gap, reordered ledger, and fork fail closed without changing checkpoint',async()=>{
  const f=fixture();try{
    const x=f.open();
    for(const frames of [[L(11)],[L(10),L(10)],[L(11),L(10)]]){
      await assert.rejects(()=>process(x,frames));
      assert.equal(x.checkpoints.read('testnet').cursor,null);
    }
    await process(x,[L(10)]);
    await assert.rejects(()=>process(x,[{...L(11),previousHash:'f'.repeat(64)}]),{code:'ledger_fork'});
    assert.equal(x.checkpoints.read('testnet').cursor,'10');
    x.db.close();
  }finally{f.dispose();}
});

test('fault injection rolls back both payments and checkpoint, then permits replay',async()=>{
  const f=fixture();try{
    const x=f.open();
    const bad={applyObservedPage:(ledgers,at)=>{x.observations.applyObservedPage(ledgers,at);throw Error('power lost before commit');}};
    await assert.rejects(()=>process({...x,observations:bad},[L(10,[P()])]),/power lost/);
    assert.equal(x.checkpoints.read('testnet').cursor,null);assert.equal(count(x.db),0);
    await process(x,[L(10,[P()])]);assert.equal(count(x.db),1);
    x.db.exec("UPDATE reconciliation_progress SET cursor=NULL,last_hash=NULL");
    await assert.rejects(()=>process(x,[L(10,[{...P(),stroops:'20000000'}])]),{code:'conflicting_observation'});
    assert.equal(count(x.db),1);assert.equal(x.checkpoints.read('testnet').cursor,null);
    x.db.close();
  }finally{f.dispose();}
});

test('concurrent and expired workers are fenced; stale worker cannot persist',async()=>{
  const f=fixture();try{
    const a=f.open(),b=f.open();
    const lease=a.checkpoints.acquire('testnet',100,10);
    assert.equal((await process(b,[L(10)])).status,'busy');
    const newer=b.checkpoints.acquire('testnet',110,10);
    assert.ok(newer&&newer.token!==lease.token);
    assert.throws(()=>a.checkpoints.commitPage('testnet',lease.token,null,'10',H(10),111,()=>a.observations.applyObservedPage([L(10,[P()])],111)),{code:'lease_lost'});
    assert.equal(count(a.db),0);
    assert.equal(b.checkpoints.commitPage('testnet',newer.token,null,'10',H(10),111,()=>b.observations.applyObservedPage([L(10,[P()])],111)),'10');
    assert.equal(count(a.db),1);
    a.db.close();b.db.close();
  }finally{f.dispose();}
});

test('Horizon adapter verifies Testnet passphrase, ledger sequence and payment lookups',async()=>{
  const hash='b'.repeat(64),token='1337';
  const routes={
    '/':{network_passphrase:'Test SDF Network ; September 2015'},
    '/ledgers?order=desc&limit=1':{_embedded:{records:[{sequence:12}]}},
    '/ledgers/10':{sequence:10,hash:H(10),prev_hash:H(9),operation_count:1},
    '/ledgers/10/operations?limit=200':{_embedded:{records:[{type:'payment',paging_token:token,transaction_hash:hash,transaction_successful:true}]}},
    '/ledgers/11':{sequence:11,hash:H(11),prev_hash:H(10),operation_count:0},
    '/ledgers/11/operations?limit=200':{_embedded:{records:[]}}
  };
  const transport=async url=>{
    const path=url.replace('https://horizon-testnet.stellar.org','');
    if(!(path in routes))throw Error('Unexpected '+path);
    return new Response(JSON.stringify(routes[path]),{headers:{'content-type':'application/json'}});
  };
  const client={network:'testnet',lookup:async key=>({network:'testnet',transaction:{hash:key,successful:true,ledger:10,operation_count:1,source_account:'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'},operations:[{type:'payment',paging_token:token,from:'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',to:'GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU',amount:'1',transaction_hash:key,transaction_successful:true,asset_type:'native'}]})};
  const feed=new HorizonLedgerPageSource({transport,client});
  const page=await feed.readAfter(9,2);
  assert.equal(page.ledgers.length,2);assert.equal(page.ledgers[0].payments[0].transactionHash,hash);assert.equal(page.ledgers[1].payments.length,0);
  routes['/'].network_passphrase='Wrong';
  await assert.rejects(()=>feed.readAfter(9,2),{code:'provider_error'});
  routes['/'].network_passphrase='Test SDF Network ; September 2015';
  routes['/ledgers/10'].sequence=12;
  await assert.rejects(()=>feed.readAfter(9,2),{code:'ledger_gap'});
  routes['/ledgers/10'].sequence=10;
  routes['/ledgers/10'].operation_count=2;
  await assert.rejects(()=>feed.readAfter(9,2),{code:'incomplete_page'});
});

test('opt-in runner opens durable SQLite and resumes from its own checkpoint',async()=>{
  const f=fixture();try{
    const source={readAfter:async after=>({head:10,ledgers:after===9?[L(10,[P()])]:[]})};
    const first=await runLedgerObserverOnce({dbPath:f.path,startLedger:10,now:100,source});
    assert.equal(first.status,'advanced');
    const second=await runLedgerObserverOnce({dbPath:f.path,startLedger:10,now:110,source});
    assert.equal(second.status,'idle');
    const db=new DatabaseSync(f.path);assert.equal(count(db),1);db.close();
    await assert.rejects(()=>runLedgerObserverOnce({dbPath:':memory:',startLedger:10,source}),/durable SQLite/);
  }finally{f.dispose();}
});

test('network delay past lease expiry prevents any checkpoint or observation commit',async()=>{
  const f=fixture();try{
    const x=f.open();
    await assert.rejects(()=>process(x,[L(10,[P()])],{clock:()=>161}),{code:'lease_lost'});
    assert.equal(x.checkpoints.read('testnet').cursor,null);
    assert.equal(count(x.db),0);
    const done=await process(x,[L(10,[P()])],{now:161,clock:()=>162});
    assert.equal(done.cursor,'10');
    assert.equal(count(x.db),1);
    x.db.close();
  }finally{f.dispose();}
});
