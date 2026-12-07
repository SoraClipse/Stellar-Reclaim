/** Read-only settlement projection over durable, previously verified operations.
 * A user submitted transaction hash never creates settlement status.
 */
import {VerifiedRefundStore} from './refund-store.mjs';
import {ReconciliationEvidence} from './reconciliation-evidence.mjs';
import {parseStroops,formatStroops} from '../../../packages/core/src/index.ts';
const HASH=/^[0-9a-f]{64}$/;
export class SettlementProjection {
 constructor(db){this.db=db;this.refunds=new VerifiedRefundStore(db);this.evidence=new ReconciliationEvidence(db);}
 read(digest){
  if(typeof digest!=='string'||!HASH.test(digest))throw new TypeError('Invalid settlement digest');
  const progress=this.refunds.progress(digest);
  const credited=BigInt(progress.refundedStroops),cap=BigInt(progress.requestedStroops);
  const operations=progress.refundedOperations;
  const keys=new Set(operations.map(x=>x.network+':'+x.transactionHash+':'+x.operationIndex));
  if(keys.size!==operations.length||credited>cap)throw Error('Corrupt settlement projection');
  const evidence=this.evidence.forRequest(digest);
  return Object.freeze({digest,network:progress.network,status:progress.status,
   refundVerified:credited>0n,refundedAmount:credited===0n?'0':formatStroops(credited),
   requestedAmount:formatStroops(cap),remainingAmount:credited===cap?'0':formatStroops(cap-credited),
   verifiedOperationCount:operations.length,verifiedOperations:operations,
   corroboratedRefunds:evidence,source:'persisted_verified_refunds'});
 }
}
