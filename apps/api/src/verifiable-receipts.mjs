/** Public, redacted receipt envelope built only from trusted durable storage.
 * "Verifiable" means deterministic SHA-256 tamper detection, not a signature,
 * an attestation by Stellar validators or proof of Horizon provider honesty.
 */
import {createHash,timingSafeEqual} from 'node:crypto';
import {VerifiedRefundStore} from './refund-store.mjs';
import {ReconciliationEvidence} from './reconciliation-evidence.mjs';
const HASH=/^[a-f0-9]{64}$/;
const safeOp=(x)=>({network:x.network,transactionHash:x.transactionHash,operationIndex:x.operationIndex});
const sortOps=(a,b)=>a.transactionHash.localeCompare(b.transactionHash)||a.operationIndex-b.operationIndex;
export function serializeReceiptFromStorage(db,digest){
 if(typeof digest!=='string'||!HASH.test(digest))throw new TypeError('Invalid request digest');
 const store=new VerifiedRefundStore(db);
 const progress=store.progress(digest);
 if(progress.network!=='testnet')throw new TypeError('Testnet receipts only');
 const original={network:progress.network,transactionHash:progress.transactionHash,operationIndex:progress.operationIndex};
 const operations=progress.refundedOperations.map(safeOp).sort(sortOps);
 const evidences=new ReconciliationEvidence(db).forRequest(digest);
 const evidenceById=new Map(evidences.map(item=>[item.transactionHash+':'+item.operationIndex,item]));
 if(evidenceById.size!==evidences.length)throw Error('Ambiguous corroboration evidence');
 for(const e of evidences)if(!operations.some(o=>o.transactionHash===e.transactionHash&&o.operationIndex===e.operationIndex))
  throw Error('Evidence without credited refund');
 const refunds=operations.map(op=>{
  const e=evidenceById.get(op.transactionHash+':'+op.operationIndex);
  return {...op,verification:e?'two_provider_agreement':'single_provider_verified',
   ...(e?{ledgerSequence:e.ledgerSequence,ledgerHash:e.ledgerHash,providers:e.providers.slice().sort(),verifiedAt:e.verifiedAt}:{})};
 });
 const base={version:1,network:'testnet',requestDigest:digest,original,status:progress.status,
  consentStatus:['accept','decline'].includes(progress.status)?progress.status:null,
  requestedStroops:progress.requestedStroops,refundedStroops:progress.refundedStroops,
  settlementVerified:progress.refundVerified===true,refunds,
  notice:'Consent is not settlement. Refunds require independently matched finalized operations.'};
 return signlessReceipt(base);
}
const stableStringify=value=>JSON.stringify(value);
function signlessReceipt(payload){
 const digest=createHash('sha256').update('stellar-reclaim.receipt.v1\n'+stableStringify(payload)).digest('hex');
 return Object.freeze({...payload,integrity:{algorithm:'sha256',digest}});
}
export function verifyReceiptIntegrity(receipt){
 if(!receipt||typeof receipt!=='object'||Array.isArray(receipt)||!receipt.integrity||
  receipt.integrity.algorithm!=='sha256'||!HASH.test(receipt.integrity.digest))return false;
 const {integrity,...payload}=receipt;
 if(Object.keys(payload).sort().join(',')!=='consentStatus,network,notice,original,refunds,refundedStroops,requestDigest,requestedStroops,settlementVerified,status,version')
  return false;
 if(payload.version!==1||payload.network!=='testnet'||!HASH.test(payload.requestDigest)||
  !payload.original||payload.original.network!=='testnet'||!HASH.test(payload.original.transactionHash)||
  !Number.isSafeInteger(payload.original.operationIndex)||payload.original.operationIndex<0||
  !['requested','accept','decline','partially_refunded','refunded'].includes(payload.status)||
  !/^(0|[1-9][0-9]*)$/.test(payload.refundedStroops)||!/^[1-9][0-9]*$/.test(payload.requestedStroops)||
  BigInt(payload.refundedStroops)>BigInt(payload.requestedStroops)||
  payload.settlementVerified!==(BigInt(payload.refundedStroops)>0n)||
  !Array.isArray(payload.refunds)||payload.refunds.length>1000)return false;
 if(!payload.refunds.every(op=>op.network==='testnet'&&HASH.test(op.transactionHash)&&
  Number.isSafeInteger(op.operationIndex)&&op.operationIndex>=0&&
  ['two_provider_agreement','single_provider_verified'].includes(op.verification)))return false;
 const expected=createHash('sha256').update('stellar-reclaim.receipt.v1\n'+stableStringify(payload)).digest();
 const received=Buffer.from(integrity.digest,'hex');
 return received.length===expected.length&&timingSafeEqual(expected,received);
}
