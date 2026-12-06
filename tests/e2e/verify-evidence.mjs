/** Issue #36: validate independently fetched finalized classic Testnet operations
 * and verify actual SEP-53 signatures. Never signs, submits, or holds seeds.
 */
import {isDeepStrictEqual} from 'node:util';
import {canonicalizeRecoveryRequest,recoveryRequestDigest,requestSigningBytes} from '../../packages/protocol/src/request.ts';
import {verifySep53AccountSignature} from '../../packages/auth/src/sep53.ts';
import {decisionSigningBytes} from '../../apps/api/src/secure-service.mjs';
import {normalizePayment} from '../../packages/ledger/src/normalize.ts';
import {matchVoluntaryRefund} from '../../packages/ledger/src/refund-matcher.ts';
import {parseStroops} from '../../packages/core/src/index.ts';

const HASH=/^[0-9a-f]{64}$/;
const SIG=/^(?:[a-fA-F0-9]{128}|[A-Za-z0-9+/]{86}==)$/;
const ref=x=>!!x&&typeof x==='object'&&!Array.isArray(x)&&HASH.test(x.hash)&&
 Number.isSafeInteger(x.operationIndex)&&x.operationIndex>=0&&x.operationIndex<100;
const proofError=code=>Object.assign(new Error(code),{code});

function validateShape(bundle){
 if(!bundle||typeof bundle!=='object'||Array.isArray(bundle)||
  bundle.network!=='testnet'||!bundle.transactions||
  !ref(bundle.transactions.original)||!ref(bundle.transactions.partial)||!ref(bundle.transactions.final)||
  !bundle.request||!SIG.test(bundle.requestSignature)||
  !bundle.decision||bundle.decision.decision!=='accept'||!HASH.test(bundle.decision.digest)||
  !HASH.test(bundle.decision.nonce)||!SIG.test(bundle.decisionSignature)||
  typeof bundle.sourceCommit!=='string'||!/^[0-9a-f]{40}$/.test(bundle.sourceCommit)||
  typeof bundle.stagingRevision!=='string'||!/^[0-9a-f]{40}$/.test(bundle.stagingRevision))
  throw proofError('invalid_evidence_bundle');
 if(bundle.sourceCommit!==bundle.stagingRevision)
  throw proofError('staging_revision_mismatch');
 const identities=Object.values(bundle.transactions).map(x=>x.hash+':'+x.operationIndex);
 if(new Set(identities).size!==3)throw proofError('duplicate_operation');
 if(Object.keys(bundle).some(k=>/seed|secret|privatekey/i.test(k)))
  throw proofError('private_material_disallowed');
}
export async function verifyTestnetEvidence(bundle,{primary,secondary,verifiedAt=new Date().toISOString()}={}){
 validateShape(bundle);
 if(!primary||!secondary||primary===secondary||typeof primary.lookup!=='function'||
  typeof secondary.lookup!=='function'||primary.network!=='testnet'||secondary.network!=='testnet')
  throw proofError('independent_testnet_clients_required');
 const {request}=canonicalizeRecoveryRequest(bundle.request);
 const digest=await recoveryRequestDigest(request);
 if(request.network!=='testnet'||digest!==bundle.decision.digest||
  request.transactionHash!==bundle.transactions.original.hash||
  request.operationIndex!==bundle.transactions.original.operationIndex||
  request.returnDestination!==request.originalSender)
  throw proofError('request_identity_mismatch');
 if(bundle.decision.nonce===request.nonce)throw proofError('reused_request_nonce');
 const [requestValid,decisionValid]=await Promise.all([
  verifySep53AccountSignature(request.originalSender,bundle.requestSignature,requestSigningBytes(request)),
  verifySep53AccountSignature(request.recipient,bundle.decisionSignature,
   decisionSigningBytes({domain:request.domain,network:'testnet',
    digest,decision:'accept',nonce:bundle.decision.nonce}))
 ]);
 if(!requestValid)throw proofError('invalid_sender_signature');
 if(!decisionValid)throw proofError('invalid_recipient_signature');
 const roles=['original','partial','final'];
 const details={};
 for(const role of roles){
  const x=bundle.transactions[role];
  const [a,b]=await Promise.all([primary.lookup(x.hash),secondary.lookup(x.hash)]);
  const pa=normalizePayment(a,x.operationIndex),pb=normalizePayment(b,x.operationIndex);
  if(!isDeepStrictEqual(pa,pb)||a.transaction.ledger!==b.transaction.ledger||
    a.transaction.hash!==b.transaction.hash||a.network!=='testnet'||b.network!=='testnet')
   throw proofError('independent_provider_disagreement');
  if(pa.type!=='payment'||!Number.isSafeInteger(a.transaction.ledger)||a.transaction.ledger<1)
   throw proofError('unsupported_or_missing_payment');
  details[role]={payment:pa,ledger:a.transaction.ledger,transactionHash:x.hash,operationIndex:x.operationIndex};
 }
 const original=details.original.payment,partial=details.partial.payment,final=details.final.payment;
 if(original.source!==request.originalSender||original.destination!==request.recipient||
  original.amount!==request.originalAmount||!isDeepStrictEqual(original.asset,request.asset))
  throw proofError('original_payment_mismatch');
 if(details.original.ledger>=details.partial.ledger||
    details.partial.ledger>details.final.ledger)
  throw proofError('invalid_ledger_order');
 const one=matchVoluntaryRefund(original,partial,request.returnDestination);
 const two=matchVoluntaryRefund(original,final,request.returnDestination);
 const cap=parseStroops(request.requestedAmount),p=BigInt(one.amountStroops),f=BigInt(two.amountStroops);
 if(one.operationKey===two.operationKey||p<=0n||p>=cap||p+f!==cap)
  throw proofError('incorrect_partial_and_final_amounts');
 return {
  schemaVersion:1,verification:'verified_two_independent_testnet_horizon_clients',
  checkedAt:verifiedAt,sourceCommit:bundle.sourceCommit,stagingRevision:bundle.stagingRevision,
  network:'testnet',original:{hash:original.transactionHash,operationIndex:original.operationIndex,
   ledger:details.original.ledger,asset:original.asset,amount:original.amount},
  partial:{hash:partial.transactionHash,operationIndex:partial.operationIndex,
   ledger:details.partial.ledger,asset:partial.asset,amount:partial.amount},
  final:{hash:final.transactionHash,operationIndex:final.operationIndex,
   ledger:details.final.ledger,asset:final.asset,amount:final.amount},
  requestDigest:digest,senderSignatureValid:true,recipientAcceptanceSignatureValid:true,
  totalReturnedStroops:(p+f).toString(),actualDeployedApiVerified:false,
  caveat:'Signatures demonstrate account authorization, not submission to a deployed API or wallet UI.',
  explorerLinks:roles.map(role=>'https://horizon-testnet.stellar.org/transactions/'+details[role].transactionHash)
 };
}
