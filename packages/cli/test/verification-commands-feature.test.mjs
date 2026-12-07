import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {runVerificationCommand} from '../src/verify-tools.mjs';
import {signedEnvelope,domain,now} from './fixtures.mjs';
import {RecoveryStorage} from '../../../apps/api/src/storage.mjs';
import {serializeReceiptFromStorage} from '../../../apps/api/src/verifiable-receipts.mjs';
const command=fileURLToPath(new URL('../src/verify-tools.mjs',import.meta.url));
const tmp=fn=>{const dir=mkdtempSync(join(tmpdir(),'cli76-'));try{return fn(dir);}finally{rmSync(dir,{recursive:true,force:true});}};
const run=(input,args)=>tmp(dir=>{
 const file=join(dir,'proof.json');writeFileSync(file,JSON.stringify(input));
 return spawnSync(process.execPath,['--experimental-strip-types',command,...args,'--input',file],{encoding:'utf8'});
});
function localReceipt(){
 return tmp(dir=>{
  const storage=new RecoveryStorage(join(dir,'data.db')),digest='a'.repeat(64);
  try{
   const request={network:'testnet',transactionHash:'b'.repeat(64),operationIndex:0,requestedAmount:'2',
    originalAmount:'2',asset:{type:'native'},recipient:'wallet',originalSender:'sender'};
   storage.db.prepare('INSERT INTO recovery_requests(digest,network,transaction_hash,operation_index,original_sender,recipient,nonce,canonical_json,signature,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(digest,'testnet',request.transactionHash,0,'sender','wallet','c'.repeat(64),JSON.stringify(request),'sig',2000);
   return serializeReceiptFromStorage(storage.db,digest);
  }finally{storage.close();}
 });
}
test('verify-envelope CLI succeeds and explicitly denies ledger settlement claims',async()=>{
 const good=await signedEnvelope(),result=run(good,['verify-envelope','--network','testnet','--domain',domain,'--now',String(now)]);
 assert.equal(result.status,0,result.stderr);const body=JSON.parse(result.stdout);
 assert.equal(body.ok,true);assert.equal(body.ledgerFinalityVerified,false);assert.equal(body.refundSettled,false);
});
test('malformed, tampered, expired, mismatched and unknown commands have nonzero exit codes',async()=>{
 const good=await signedEnvelope();
 assert.equal(run({...good,request:{...good.request,requestedAmount:'1'}},
  ['verify-envelope','--network','testnet','--domain',domain,'--now',String(now)]).status,3);
 assert.equal(run(good,['verify-envelope','--network','testnet','--domain',domain,'--now',String(good.request.expiresAt)]).status,4);
 assert.equal(run(good,['verify-envelope','--network','testnet','--domain','https://wrong.example','--now',String(now)]).status,5);
 assert.equal(run(good,['unknown']).status,2);
 assert.equal(run({receipt:'broken'},['verify-receipt']).status,7);
 const feedback=[];assert.equal(await runVerificationCommand(['--help'],{write:s=>feedback.push(s)}),0);
 assert.match(feedback[0],/verify-receipt/);
});
test('receipt-integrity CLI detects tampering but never asserts cryptographic authenticity',()=>{
 const good=localReceipt();const runOk=run(good,['verify-receipt']);
 assert.equal(runOk.status,0,runOk.stderr);
 assert.equal(JSON.parse(runOk.stdout).cryptographicSignatureVerified,false);
 assert.equal(JSON.parse(runOk.stdout).ledgerFinalityVerified,false);
 const edited={...good,refundedStroops:'20000000'};
 assert.equal(run(edited,['verify-receipt']).status,7);
});
