#!/usr/bin/env node
import {readFileSync,statSync} from 'node:fs';
import {verifyOfflineEnvelope,OfflineVerificationError} from './index.ts';

const USAGE='Usage: node --experimental-strip-types packages/cli/src/run.mjs --input FILE --network testnet|public --domain HTTPS_ORIGIN [--now UNIX_SECONDS] [--json]';
const EXIT={invalid_input:2,invalid_signature:3,expired:4,scope_mismatch:5,unsupported:6,invalid_attestation:7};
function parse(argv){
 if(argv.length===1&&argv[0]==='--help')return {help:true};
 const options={json:false};
 for(let i=0;i<argv.length;i++){
  const option=argv[i];
  if(option==='--json'){if(options.json)throw Error('Duplicate --json');options.json=true;continue;}
  if(!['--input','--network','--domain','--now'].includes(option)||argv[i+1]===undefined||argv[i+1].startsWith('--'))throw Error('Invalid CLI arguments');
  const name=option.slice(2);
  if(Object.hasOwn(options,name))throw Error('Duplicate option');
  options[name]=argv[++i];
 }
 if(!options.input||!options.network||!options.domain)throw Error('Missing required CLI arguments');
 if(options.now!==undefined&&!/^(0|[1-9][0-9]*)$/.test(options.now))throw Error('Invalid unix timestamp');
 return options;
}
async function main(){
 const json=process.argv.slice(2).includes('--json');
 try{
  const flags=parse(process.argv.slice(2));
  if(flags.help){console.log(USAGE);return;}
  if(statSync(flags.input).size>65536)throw Error('Input exceeds 64 KiB');
  let input;
  try{input=JSON.parse(readFileSync(flags.input,'utf8'));}catch{throw Error('Input must be a readable JSON file');}
  const now=flags.now===undefined?Math.floor(Date.now()/1000):Number(flags.now);
  const result=await verifyOfflineEnvelope(input,{network:flags.network,domain:flags.domain,now});
  if(flags.json)console.log(JSON.stringify(result,null,2));
  else console.log('OFFLINE VERIFICATION: PASS\nNetwork: '+result.network+'\nDomain: '+result.domain+'\nRequest digest: '+result.requestDigest+'\nSender signature: valid\nReceipt attestations: '+result.receiptAttestationsVerified+'\nAttested amount (stroops): '+result.attestedAmountStroops+'\nLedger finality: NOT VERIFIED\nRefund settlement: NOT VERIFIED\n'+result.notice);
 }catch(e){
  const err=e instanceof OfflineVerificationError?e:new OfflineVerificationError('invalid_input','Invalid CLI arguments or input file');
  process.exitCode=EXIT[err.code];
  if(json)console.log(JSON.stringify({ok:false,code:err.code,message:err.message},null,2));
  else console.error('OFFLINE VERIFICATION: FAIL ('+err.code+')\n'+err.message+'\n'+USAGE);
 }
}
await main();
