/** Account-scoped aggregates. Never return another account's digests,
 * notes, request IDs or transaction references. Money is exact BigInt stroops.
 */
import {assertAccount,parseStroops,formatStroops} from '../../../packages/core/src/index.ts';
import {VerifiedRefundStore} from './refund-store.mjs';
const HASH=/^[0-9a-f]{64}$/;
const MAX=9223372036854775807n;
function value(n){if(n<0n||n>MAX)throw new RangeError('Invalid aggregate amount');return n===0n?'0':formatStroops(n);}
const key=asset=>asset.type==='native'?'XLM':asset.code+':'+asset.issuer;
export class RecoveryAnalytics {
 constructor(db){this.db=db;new VerifiedRefundStore(db);this.rows=db.prepare(`SELECT r.digest,r.canonical_json,
   d.decision FROM recovery_requests r
   LEFT JOIN recipient_decisions d ON d.request_digest=r.digest
   WHERE r.network='testnet' AND (r.original_sender=? OR r.recipient=?)
   ORDER BY r.digest LIMIT 1001`);
  this.paid=db.prepare('SELECT amount_stroops FROM verified_refunds WHERE request_digest=?');
 }
 forAccount(authenticatedAccount){
  const account=assertAccount(authenticatedAccount);
  const found=this.rows.all(account,account);
  if(found.length>1000)throw new RangeError('Account analytics limit exceeded; paginate server-side');
  const groups=new Map();
  for(const row of found){
   if(typeof row.digest!=='string'||!HASH.test(row.digest))throw Error('Corrupt account request');
   const data=JSON.parse(row.canonical_json);
   if(data.network!=='testnet'||![data.originalSender,data.recipient].includes(account))throw Error('Invalid account scope');
   const asset=data.asset;
   if(!asset||asset.type!=='native'&&!(asset.type==='credit'&&
     typeof asset.code==='string'&&/^[A-Za-z0-9]{1,12}$/.test(asset.code)&&
     typeof asset.issuer==='string'))throw Error('Invalid request asset');
   const unit=key(asset);
   const entry=groups.get(unit)??{asset,requests:0,consented:0,declined:0,
     requested:0n,verifiedRefunded:0n};
   const cap=parseStroops(data.requestedAmount);
   const paid=this.paid.all(row.digest).reduce((sum,op)=>sum+BigInt(op.amount_stroops),0n);
   if(paid<0n||paid>cap)throw Error('Corrupt verified settlement');
   entry.requests++;entry.requested+=cap;entry.verifiedRefunded+=paid;
   if(row.decision==='accept')entry.consented++;
   if(row.decision==='decline')entry.declined++;
   groups.set(unit,entry);
  }
  return {network:'testnet',requestCount:found.length,byAsset:Array.from(groups.entries()).sort((a,b)=>a[0].localeCompare(b[0]))
   .map(([assetId,x])=>({assetId,asset:x.asset,requests:x.requests,consented:x.consented,
    declined:x.declined,requestedAmount:value(x.requested),
    verifiedRefundedAmount:value(x.verifiedRefunded),
    remainingAmount:value(x.requested-x.verifiedRefunded)}))};
 }
}
