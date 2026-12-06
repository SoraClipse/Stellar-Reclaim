import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {verifyOfflineEnvelope,receiptSigningBytes,canonicalizeReceiptAttestation,OfflineVerificationError} from '../src/index.ts';
import {requestSigningBytes} from '../../protocol/src/request.ts';
import {sender,recipient,now,domain,request,requestSignature,signBytes,signedEnvelope} from './fixtures.mjs';

const context={network:'testnet',domain,now};
const path=new URL('../src/run.mjs',import.meta.url);
const golden=JSON.parse(readFileSync(new URL('./golden/valid.json',import.meta.url),'utf8'));
const errCode=code=>error=>error instanceof OfflineVerificationError && error.code===code;
const clone=x=>JSON.parse(JSON.stringify(x));
function cli(input,{network='testnet',origin=domain,at=now,extra=[]}={}){
 const dir=mkdtempSync(join(tmpdir(),'reclaim-cli-'));const file=join(dir,'input.json');
 try{writeFileSync(file,JSON.stringify(input));return spawnSync(process.execPath,['--experimental-strip-types',fileURLToPath(path),'--input',file,'--network',network,'--domain',origin,'--now',String(at),'--json',...extra],{encoding:'utf8'});}finally{rmSync(dir,{recursive:true,force:true});}
}

test('canonical original-sender request and signed recipient receipt match JSON golden',async()=>{
 const input=await signedEnvelope();const result=await verifyOfflineEnvelope(input,context);
 assert.deepEqual(result,golden);
 assert.equal(result.requestSignatureValid,true);
 assert.equal(result.receiptAttestationsVerified,1);
 assert.equal(result.attestedAmountStroops,'55000000');
 assert.equal(result.ledgerFinalityVerified,false);
 assert.equal(result.refundSettled,false);
 assert.deepEqual(JSON.parse(JSON.stringify(result)),golden);
 assert.notDeepEqual(requestSigningBytes({...input.request,requestedAmount:'11'}),requestSigningBytes(input.request));
});

test('request without receipts validates signature but does not assert settlement',async()=>{
 const result=await verifyOfflineEnvelope(await signedEnvelope({withReceipt:false}),context);
 assert.equal(result.receiptAttestationsVerified,0);
 assert.equal(result.attestedAmountStroops,'0');
 assert.equal(result.refundSettled,false);
});

test('rejects modified signature bytes, modified signed request, and forged receipt signatures',async()=>{
 const input=await signedEnvelope();
 await assert.rejects(verifyOfflineEnvelope({...input,signature:signBytes(recipient.key,requestSigningBytes(request))},context),errCode('invalid_signature'));
 await assert.rejects(verifyOfflineEnvelope({...input,request:{...request,requestedAmount:'11'}},context),errCode('invalid_signature'));
 const fake=clone(input);fake.receipts[0].signature=signBytes(sender.key,receiptSigningBytes(fake.receipts[0].attestation));
 await assert.rejects(verifyOfflineEnvelope(fake,context),errCode('invalid_signature'));
 const changed=clone(input);changed.receipts[0].attestation.amount='3';
 await assert.rejects(verifyOfflineEnvelope(changed,context),errCode('invalid_signature'));
});

test('enforces explicit domain, network, expiry and not-yet-valid semantics',async()=>{
 const input=await signedEnvelope();
 await assert.rejects(verifyOfflineEnvelope(input,{...context,network:'public'}),errCode('scope_mismatch'));
 await assert.rejects(verifyOfflineEnvelope(input,{...context,domain:'https://other.example'}),errCode('scope_mismatch'));
 await assert.rejects(verifyOfflineEnvelope(input,{...context,now:request.expiresAt}),errCode('expired'));
 await assert.rejects(verifyOfflineEnvelope(input,{...context,now:request.issuedAt-31}),errCode('expired'));
 const bad=clone(input);bad.receipts[0].attestation.network='public';
 await assert.rejects(verifyOfflineEnvelope(bad,context),errCode('scope_mismatch'));
});

test('rejects duplicated claims, overstated totals, mismatched signer and refund destination',async()=>{
 const input=await signedEnvelope();
 await assert.rejects(verifyOfflineEnvelope({...input,receipts:[input.receipts[0],input.receipts[0]]},context),errCode('invalid_attestation'));
 const over=clone(input);over.receipts[0].attestation.amount='13';
 over.receipts[0].signature=signBytes(recipient.key,receiptSigningBytes(over.receipts[0].attestation));
 await assert.rejects(verifyOfflineEnvelope(over,context),errCode('invalid_attestation'));
 const badDest=clone(input);badDest.receipts[0].attestation.destination=recipient.account;
 await assert.rejects(verifyOfflineEnvelope(badDest,context),errCode('invalid_attestation'));
 const wrong=clone(input);wrong.receipts[0].attestation.sender=sender.account;
 await assert.rejects(verifyOfflineEnvelope(wrong,context),errCode('invalid_attestation'));
});

test('rejects noncanonical receipt payloads and unknown properties',async()=>{
 const input=await signedEnvelope();const raw=input.receipts[0].attestation;
 for(const bad of [{...raw,amount:'5.5000000'},{...raw,operationIndex:100},{...raw,extra:true},{...raw,asset:{type:'credit',code:'USD'}},{...raw,requestDigest:'f'.repeat(64)},{...raw,observedAt:-1}]){
  const altered=clone(input);altered.receipts[0].attestation=bad;
  await assert.rejects(verifyOfflineEnvelope(altered,context));
 }
 assert.deepEqual(canonicalizeReceiptAttestation(raw).attestation,raw);
});

test('malformed/untrusted input fuzz samples reject without uncaught errors',async()=>{
 const input=await signedEnvelope();
 const variants=[null,[],1,'',{}, {request}, {request,signature:requestSignature,extra:'injected'},
  {...input,receipts:'yes'}, {...input,receipts:Array.from({length:21},()=>input.receipts[0])},
  {...input,request:{...request,transactionHash:'A'.repeat(64)}},
  {...input,request:{...request,nonce:'a'.repeat(65)}},
  {...input,request:{...request,requestedAmount:'0'}},
  {...input,request:{...request,asset:{type:'native',issuer:sender.account}}},
  {...input,request:{...request,domain:'http://unsafe.example'}},
  {...input,request:{...request,originalSender:'S'.repeat(56)}},
  {...input,signature:'not-base64'},
  {...input,receipts:[{attestation:input.receipts[0].attestation,signature:123}]},
  {...input,receipts:[{attestation:input.receipts[0].attestation,signature:input.receipts[0].signature,extra:true}]}];
 for(const variant of variants)await assert.rejects(verifyOfflineEnvelope(variant,context),err=>err instanceof OfflineVerificationError);
});

test('CLI returns stable JSON golden and human-readable output',async()=>{
 const input=await signedEnvelope();const run=cli(input);
 assert.equal(run.status,0,run.stderr);
 assert.deepEqual(JSON.parse(run.stdout),golden);
 const dir=mkdtempSync(join(tmpdir(),'reclaim-cli-human-'));const file=join(dir,'input.json');
 try{
  writeFileSync(file,JSON.stringify(input));
  const human=spawnSync(process.execPath,['--experimental-strip-types',fileURLToPath(path),'--input',file,'--network','testnet','--domain',domain,'--now',String(now)],{encoding:'utf8'});
  assert.equal(human.status,0,human.stderr);assert.match(human.stdout,/OFFLINE VERIFICATION: PASS/);assert.match(human.stdout,/Ledger finality: NOT VERIFIED/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CLI reports machine-readable error codes and distinct process exit codes',async()=>{
 const good=await signedEnvelope();
 const bad={...good,signature:signBytes(recipient.key,requestSigningBytes(request))};
 const signature=cli(bad);assert.equal(signature.status,3);assert.equal(JSON.parse(signature.stdout).code,'invalid_signature');
 const mismatch=cli(good,{network:'public'});assert.equal(mismatch.status,5);assert.equal(JSON.parse(mismatch.stdout).code,'scope_mismatch');
 const expired=cli(good,{at:request.expiresAt});assert.equal(expired.status,4);assert.equal(JSON.parse(expired.stdout).code,'expired');
 const duplicate=cli(good,{extra:['--network','public']});assert.equal(duplicate.status,2);assert.equal(JSON.parse(duplicate.stdout).code,'invalid_input');
});
