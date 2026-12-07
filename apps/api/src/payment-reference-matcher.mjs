/** A ledger memo corroborates a request digest; it never identifies an
 * operation by itself or proves voluntary authorization.
 */
import {assertTransactionHash} from '../../../packages/core/src/index.ts';
const HASH=/^[0-9a-f]{64}$/;
export class PaymentReferenceError extends Error{
 constructor(code){super(code);this.code=code;this.name='PaymentReferenceError';}
}
/** Caller MUST supply independently verified transaction + operation references. */
export function matchPaymentReference({memoType,memo,network,transactionHash,operationIndex,candidates}){
 if(network!=='testnet'||!Number.isSafeInteger(operationIndex)||operationIndex<0||operationIndex>99)
  throw new PaymentReferenceError('invalid_operation_identity');
 let hash;try{hash=assertTransactionHash(transactionHash);}catch{throw new PaymentReferenceError('invalid_operation_identity');}
 if(memoType!=='hash'||typeof memo!=='string'||!Array.isArray(candidates)||candidates.length>100)
  throw new PaymentReferenceError('unsupported_memo');
 const binary=Buffer.from(memo,'base64');
 if(binary.length!==32||binary.toString('base64')!==memo)throw new PaymentReferenceError('malformed_memo');
 const requestDigest=binary.toString('hex');
 const matched=candidates.filter(c=>c?.digest===requestDigest&&c?.network==='testnet'&&
  c?.status==='accept'&&c?.transactionHash===hash&&c?.operationIndex===operationIndex);
 if(matched.length>1)return {status:'ambiguous',requestDigest,needsExplicitConfirmation:true,operation:{network,transactionHash:hash,operationIndex}};
 if(matched.length===0)return {status:'unmatched',operation:{network,transactionHash:hash,operationIndex}};
 return {status:'matched',requestDigest,operation:{network,transactionHash:hash,operationIndex},needsExplicitConfirmation:false};
}
