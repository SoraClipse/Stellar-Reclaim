#!/usr/bin/env node
/** Issue #76: extension of the existing offline CLI with a public receipt
 * integrity command. Neither command checks Stellar ledger finality.
 */
import {readFileSync,statSync} from 'node:fs';
import {verifyOfflineEnvelope,OfflineVerificationError} from './index.ts';
import {verifyReceiptIntegrity} from '../../../apps/api/src/verifiable-receipts.mjs';

const HELP='Usage: node --experimental-strip-types packages/cli/src/verify-tools.mjs <verify-envelope|verify-receipt> --input FILE [--domain HTTPS_ORIGIN --network testnet --now UNIX_SECONDS]';
const EXIT={invalid_input:2,invalid_signature:3,expired:4,scope_mismatch:5,unsupported:6,invalid_attestation:7};
function options(argv){
 if(argv.length===1&&argv[0]==='--help')return {help:true};
 const command=argv[0];if(!['verify-envelope','verify-receipt'].includes(command))throw Error('invalid_command');
 const flags={command};
 for(let i=1;i<argv.length;i+=2){
  if(!['--input','--domain','--network','--now'].includes(argv[i])||!argv[i+1]||argv[i+1].startsWith('--')||
   Object.hasOwn(flags,argv[i].slice(2)))throw Error('invalid_option');
  flags[argv[i].slice(2)]=argv[i+1];
 }
 if(!flags.input||flags.input==='-'||
  (command==='verify-envelope'&&(!flags.domain||flags.network!=='testnet'))||
  (command==='verify-receipt'&&(flags.domain||flags.network||flags.now))||
  (flags.now!==undefined&&!/^(0|[1-9][0-9]*)$/.test(flags.now)))throw Error('invalid_option');
 return flags;
}
export async function runVerificationCommand(argv,{write=console.log}={}){
 let flags;
 try{
  flags=options(argv);
  if(flags.help){write(HELP);return 0;}
  const stat=statSync(flags.input);
  if(!stat.isFile()||stat.size>65536)throw Error('invalid_file');
  const input=JSON.parse(readFileSync(flags.input,'utf8'));
  if(flags.command==='verify-receipt'){
   if(!verifyReceiptIntegrity(input))return report(false,'invalid_attestation',7,write);
   write(JSON.stringify({ok:true,mode:'receipt_integrity',cryptographicSignatureVerified:false,
    ledgerFinalityVerified:false,refundSettled:false,notice:'An unkeyed receipt hash does not prove origin or settlement.'}));
   return 0;
  }
  const result=await verifyOfflineEnvelope(input,{domain:flags.domain,network:flags.network,
   now:flags.now===undefined?Math.floor(Date.now()/1000):Number(flags.now)});
  write(JSON.stringify(result));return 0;
 }catch(error){
  const code=error instanceof OfflineVerificationError?error.code:'invalid_input';
  return report(false,code,EXIT[code]??2,write);
 }
}
function report(ok,code,exit,write){write(JSON.stringify({ok,code}));return exit;}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url){
 process.exitCode=await runVerificationCommand(process.argv.slice(2));
}
