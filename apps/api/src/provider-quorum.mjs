/** Provider quorum with operator attestation and immutable provenance.
 * Configuration checks cannot attest independent DNS, legal administration
 * or honest Horizon responses. The operator MUST validate this out of band.
 */
import {isDeepStrictEqual} from 'node:util';
import {isTrustedPublicHorizonOrigin} from '../../../packages/ledger/src/client.ts';
const HASH=/^[0-9a-f]{64}$/;
export class QuorumFailure extends Error {constructor(code){super(code);this.code=code;this.name='QuorumFailure';}}
export function validateIndependentProviders(primary,secondary){
 const valid=p=>p&&typeof p.id==='string'&&p.id.length>0&&p.id.length<=200&&
  isTrustedPublicHorizonOrigin(p.origin)&&typeof p.operator==='string'&&p.operator.length>0&&p.operator.length<=200&&
  p.attestedIndependent===true&&p.source&&typeof p.source.readAfter==='function';
 if(!valid(primary)||!valid(secondary))throw new QuorumFailure('provider_attestation_required');
 if(primary.id===secondary.id||primary.origin===secondary.origin||
    primary.operator.trim().toLowerCase()===secondary.operator.trim().toLowerCase()||
    primary.source===secondary.source)throw new QuorumFailure('not_independent');
 return true;
}
export async function corroborateLedgerPage(primary,secondary,after,limit){
 validateIndependentProviders(primary,secondary);
 if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>10)
  throw new QuorumFailure('invalid_bounds');
 let a,b;
 try{[a,b]=await Promise.all([primary.source.readAfter(after,limit),secondary.source.readAfter(after,limit)]);}
 catch{throw new QuorumFailure('provider_unavailable');}
 if(!a||!b||!Number.isSafeInteger(a.head)||!Number.isSafeInteger(b.head)||
  !Array.isArray(a.ledgers)||!Array.isArray(b.ledgers)||a.ledgers.length>limit||
  !isDeepStrictEqual(a.ledgers,b.ledgers))throw new QuorumFailure('provider_disagreement');
 const end=a.ledgers.at(-1)?.sequence??after;
 if(a.head<end||b.head<end)throw new QuorumFailure('invalid_provider_head');
 for(const frame of a.ledgers){
  if(!Number.isSafeInteger(frame.sequence)||!HASH.test(frame.hash)||!HASH.test(frame.previousHash))
   throw new QuorumFailure('invalid_ledger_evidence');
 }
 return {page:a,provenance:Object.freeze({
  network:'testnet',primary:{id:primary.id,origin:primary.origin,operator:primary.operator},
  secondary:{id:secondary.id,origin:secondary.origin,operator:secondary.operator},
  firstLedger:a.ledgers[0]?.sequence??null,lastLedger:end,
  headA:a.head,headB:b.head,agreement:'exact_page',verification:'operator_attested_two_provider_agreement'
 })};
}
