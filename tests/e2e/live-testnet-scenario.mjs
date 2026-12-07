/** Explicit read-only Testnet verification. Never signs or broadcasts transactions.
 * Requires real pre-existing Testnet hashes supplied by the operator.
 */
import {readFileSync,writeFileSync} from 'node:fs';
import {StellarLedgerClient} from '../../packages/ledger/src/client.ts';
import {normalizePayment} from '../../packages/ledger/src/normalize.ts';
import {matchVoluntaryRefund} from '../../packages/ledger/src/refund-matcher.ts';
import {parseStroops} from '../../packages/core/src/index.ts';
const HASH=/^[a-f0-9]{64}$/;
function ref(obj,label){
 if(!obj||typeof obj!=='object'||!HASH.test(obj.hash)||!Number.isSafeInteger(obj.operationIndex)||
  obj.operationIndex<0||obj.operationIndex>=100)throw Error(label+': invalid transaction hash or operation index');
 return {hash:obj.hash,operationIndex:obj.operationIndex};
}
function validate(manifest){
 if(!manifest||typeof manifest!=='object'||manifest.network!=='testnet'||!manifest.transactions)
  throw Error('Expected Testnet manifest');
 const original=ref(manifest.transactions.original,'original'),partial=ref(manifest.transactions.partial,'partial'),final=ref(manifest.transactions.final,'final');
 const unique=new Set([original,partial,final].map(x=>x.hash+':'+x.operationIndex));
 if(unique.size!==3)throw Error('Duplicate operation reference');
 if(Object.keys(manifest).some(k=>/secret|seed|private|mnemonic|token/i.test(k)))throw Error('Secret fields forbidden');
 return {original,partial,final};
}
export async function verifyScenario(manifest,{client=new StellarLedgerClient('testnet'),checkedAt=new Date().toISOString()}={}){
 const refs=validate(manifest),roles=['original','partial','final'],payments={};
 if(client.network!=='testnet'||typeof client.lookup!=='function')throw Error('Requires Testnet Horizon lookup client');
 for(const role of roles){
  const x=refs[role],lookup=await client.lookup(x.hash);
  if(lookup.network!=='testnet'||lookup.transaction.hash!==x.hash||!lookup.transaction.successful)
   throw Error('Unfinalized or wrong-network evidence');
  const op=normalizePayment(lookup,x.operationIndex);
  if(op.type!=='payment')throw Error('Only finalized classic direct payments supported');
  payments[role]={op,ledger:lookup.transaction.ledger};
 }
 const a=payments.original,b=payments.partial,c=payments.final;
 if(!(a.ledger<b.ledger&&b.ledger<=c.ledger))throw Error('Refund ledger order invalid');
 const p=matchVoluntaryRefund(a.op,b.op,a.op.source),f=matchVoluntaryRefund(a.op,c.op,a.op.source);
 const total=BigInt(p.amountStroops)+BigInt(f.amountStroops),original=BigInt(a.op.stroops);
 if(BigInt(p.amountStroops)<=0n||BigInt(p.amountStroops)>=original||total!==original||
  total>parseStroops(a.op.amount))throw Error('Partial or final refund amount invalid');
 const operation=(x)=>({hash:x.op.transactionHash,operationIndex:x.op.operationIndex,ledger:x.ledger,
  amount:x.op.amount,asset:x.op.asset});
 return {schemaVersion:1,verification:'read_only_horizon_testnet_transactions',network:'testnet',checkedAt,
  original:operation(a),partial:operation(b),final:operation(c),
  totalReturnedStroops:total.toString(),actualSignedRequestVerified:false,
  actualRecipientAcceptanceVerified:false,actualDeployedApiVerified:false,
  limitations:['One public Horizon provider does not establish independence from another operator.',
   'Public transfers alone do not prove signed recovery request, recipient consent or deployed API accounting.']};
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).pathname===new URL(import.meta.url).pathname){
 const file=process.env.RECLAIM_TESTNET_SCENARIO_FILE;
 if(!file)throw Error('Set RECLAIM_TESTNET_SCENARIO_FILE to a local JSON manifest of public hashes and operation indexes');
 const manifest=JSON.parse(readFileSync(file,'utf8'));
 const report=await verifyScenario(manifest);
 if(process.env.RECLAIM_TESTNET_REPORT_FILE){
  const name=process.env.RECLAIM_TESTNET_REPORT_FILE;
  if(name===file)throw Error('Report cannot overwrite manifest');
  writeFileSync(name,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
 }else console.log(JSON.stringify(report,null,2));
}
