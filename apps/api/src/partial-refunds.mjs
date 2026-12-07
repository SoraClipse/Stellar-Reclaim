/** Issue #56: deterministic partial-refund command port.
 * IMPORTANT: only a trusted reconciliation worker may call applyVerified().
 * Verification of both on-chain payments is outside this module.
 */
import {VerifiedRefundStore} from './refund-store.mjs';

const HASH=/^[0-9a-f]{64}$/;
const MAX=9223372036854775807n;
export class PartialRefundError extends Error{
 constructor(code){super(code);this.name='PartialRefundError';this.code=code;}
}
function stroops(value,allowZero=false){
 if(typeof value!=='string'||!/^(0|[1-9][0-9]*)$/.test(value))throw new PartialRefundError('invalid_amount');
 const n=BigInt(value);
 if(n>MAX||(!allowZero&&n===0n))throw new PartialRefundError('invalid_amount');
 return n;
}
export function remainingBalance({requestedStroops,refundedStroops}){
 const cap=stroops(requestedStroops),paid=stroops(refundedStroops,true);
 if(paid>cap)throw new PartialRefundError('overpayment');
 return {requestedStroops:cap.toString(),refundedStroops:paid.toString(),remainingStroops:(cap-paid).toString(),
  settled:paid===cap};
}
export class PartialRefundCommands{
 constructor(db){this.db=db;this.store=new VerifiedRefundStore(db);}
 status(digest){
  if(!HASH.test(digest))throw new PartialRefundError('invalid_request');
  const current=this.store.progress(digest);
  return {...current,...remainingBalance(current)};
 }
 /** Must have a previously corroborated, final on-chain refund operation.
  * In one BEGIN IMMEDIATE transaction, enforced uniqueness and the remaining
  * cap are rechecked. No wallet signature or transaction is produced here.
  */
 applyVerified({digest,refund,at,verification}){
  if(!HASH.test(digest)||!refund||!Number.isSafeInteger(at)||at<0||verification?.corroborated!==true||
    verification?.network!==refund.network||verification?.transactionHash!==refund.transactionHash||
    verification?.operationIndex!==refund.operationIndex||verification?.amountStroops!==refund.stroops)
   throw new PartialRefundError('unverified_refund');
  stroops(refund.stroops);
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const before=this.status(digest),remaining=BigInt(before.remainingStroops),delta=stroops(refund.stroops);
   if(delta>remaining)throw new PartialRefundError('overpayment');
   this.store.applyVerifiedInTransaction({digest,refund,at});
   const after=this.status(digest);
   this.db.exec('COMMIT');
   return after;
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
}
