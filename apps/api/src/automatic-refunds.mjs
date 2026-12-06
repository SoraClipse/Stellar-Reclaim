/** Explicit opt-in two-provider, crash-safe refund reconciliation (Testnet).
 * Never starts on API boot; no wallet signing or transfer submission.
 */
import {isDeepStrictEqual} from 'node:util';
import {RecoveryStorage} from './storage.mjs';
import {VerifiedRefundStore} from './refund-store.mjs';
import {ReconciliationState} from './reconciliation-state.mjs';
import {ReconciliationObservations} from './reconciliation-observations.mjs';
import {ReconciliationEvidence} from './reconciliation-evidence.mjs';
import {runReconciliationBatch} from '../../../packages/ledger/src/reconcile.ts';
import {corroboratePayment,ProviderDisagreement} from './provider-agreement.mjs';
import {matchVoluntaryRefund} from '../../../packages/ledger/src/refund-matcher.ts';

export class AutomaticRefundError extends Error {
 constructor(code){super(code);this.name='AutomaticRefundError';this.code=code;}
}
const HASH=/^[0-9a-f]{64}$/;
function assertProvider(pair){
 if(!pair||typeof pair.id!=='string'||!pair.id||pair.id.length>200||
   !pair.source||typeof pair.source.readAfter!=='function'||
   !pair.client||pair.client.network!=='testnet'||typeof pair.client.lookup!=='function')
  throw new AutomaticRefundError('invalid_provider');
}
function sameRequestPayment(original,request){
 return original.network==='testnet'&&original.type==='payment'&&
  original.transactionHash===request.transactionHash&&
  original.operationIndex===request.operationIndex&&
  original.source===request.originalSender&&original.destination===request.recipient&&
  original.amount===request.originalAmount&&
  isDeepStrictEqual(original.asset,request.asset);
}
function assertPages(a,b){
 if(!a||!b||!Number.isSafeInteger(a.head)||!Number.isSafeInteger(b.head)||
   !Array.isArray(a.ledgers)||!Array.isArray(b.ledgers)||
   !isDeepStrictEqual(a.ledgers,b.ledgers))
  throw new ProviderDisagreement();
 const last=a.ledgers.at(-1);
 if(last&&(!Number.isSafeInteger(last.sequence)||b.head<last.sequence||a.head<last.sequence))
  throw new ProviderDisagreement();
}
/** One bounded page: verify asynchronously before entering the fenced transaction.
 * Inside that transaction persist observations + refund credit + source evidence
 * + ledger checkpoint; a crash or cap violation rolls everything back.
 */
export async function runAutomaticRefundBatch({
 dbPath,startLedger,primary,secondary,now,clock,maxLedgers=3,leaseSeconds=60
}={}){
 if(typeof dbPath!=='string'||!dbPath||dbPath===':memory:'||
   !Number.isSafeInteger(startLedger)||startLedger<1)
  throw new AutomaticRefundError('invalid_storage_or_start');
 assertProvider(primary);assertProvider(secondary);
 if(primary.id===secondary.id||primary.source===secondary.source||
    primary.client===secondary.client)
  throw new AutomaticRefundError('independent_providers_required');
 const initial=now===undefined?Math.floor(Date.now()/1000):now;
 const currentClock=clock??(now===undefined?()=>Math.floor(Date.now()/1000):()=>now);
 const store=new RecoveryStorage(dbPath);
 try{
  const db=store.db,checkpoints=new ReconciliationState(db);
  const observations=new ReconciliationObservations(db);
  const credits=new VerifiedRefundStore(db);
  const evidence=new ReconciliationEvidence(db);
  const existing=db.prepare(`SELECT request_digest,amount_stroops FROM verified_refunds
    WHERE network='testnet' AND transaction_hash=? AND operation_index=?`);
  const candidates=db.prepare(`SELECT r.digest,r.canonical_json FROM recovery_requests r
    INNER JOIN recipient_decisions d ON d.request_digest=r.digest
    WHERE r.network='testnet' AND d.decision='accept' AND r.recipient=? LIMIT 101`);
  let intents=[],matched=0;
  const source={readAfter:async(after,limit)=>{
   const [a,b]=await Promise.all([primary.source.readAfter(after,limit),secondary.source.readAfter(after,limit)]);
   assertPages(a,b);
   // Refuse any provider page that skips or reorders the next expected ledger
   // before spending time on the optional refund-candidate lookups.
   let expected=after+1;
   for(const frame of a.ledgers){
    if(frame.sequence!==expected)
     throw new AutomaticRefundError(frame.sequence<expected?'ledger_reordered':'ledger_gap');
    expected++;
   }
   const planned=[];
   for(const frame of a.ledgers){
    for(const payment of frame.payments){
     if(payment.network!=='testnet'||payment.type!=='payment'||!HASH.test(payment.transactionHash))
      throw new AutomaticRefundError('invalid_payment');
     const found=candidates.all(payment.source);
     if(found.length>100)throw new AutomaticRefundError('too_many_candidate_requests');
     const possible=found.filter(row=>{
      const request=JSON.parse(row.canonical_json);
      return request.returnDestination===payment.destination&&isDeepStrictEqual(request.asset,payment.asset);
     });
     if(possible.length>1)throw new AutomaticRefundError('ambiguous_refund_request');
     if(possible.length===0)continue;
     const {digest,canonical_json}=possible[0];
     const request=JSON.parse(canonical_json);
     if(payment.transactionHash===request.transactionHash&&payment.operationIndex===request.operationIndex)
      throw new AutomaticRefundError('self_refund');
     // Both the candidate refund and the original must be individually checked
     // by both Horizon clients, not inferred from matching page headers alone.
     const [observed,original]=await Promise.all([
      corroboratePayment(primary.client,secondary.client,payment.transactionHash,payment.operationIndex),
      corroboratePayment(primary.client,secondary.client,request.transactionHash,request.operationIndex)
     ]);
     if(!isDeepStrictEqual(payment,observed)||!sameRequestPayment(original,request))
      throw new ProviderDisagreement();
     const [originalLookup,refundLookupA,refundLookupB]=await Promise.all([
      primary.client.lookup(request.transactionHash),
      primary.client.lookup(payment.transactionHash),
      secondary.client.lookup(payment.transactionHash)
     ]);
     if(refundLookupA.transaction.ledger!==frame.sequence||
        refundLookupB.transaction.ledger!==frame.sequence)
      throw new AutomaticRefundError('observed_ledger_mismatch');
     // A return transfer must carry the exact 32-byte signed-request digest
     // as a Stellar hash memo. Sender/recipient/asset coincidence is not intent.
     const digestMemo=Buffer.from(digest,'hex').toString('base64');
     if(refundLookupA.transaction.memo_type!=='hash'||
        refundLookupB.transaction.memo_type!=='hash'||
        refundLookupA.transaction.memo!==digestMemo||
        refundLookupB.transaction.memo!==digestMemo)
      throw new AutomaticRefundError('refund_request_memo_mismatch');
     if(originalLookup.transaction.ledger>=frame.sequence)
      throw new AutomaticRefundError('refund_precedes_original_payment');
     const matchedRefund=matchVoluntaryRefund(original,observed,request.returnDestination);
     planned.push({digest,refund:{network:'testnet',transactionHash:observed.transactionHash,
      operationIndex:observed.operationIndex,stroops:matchedRefund.amountStroops},
      ledgerSequence:frame.sequence,ledgerHash:frame.hash});
     if(planned.length>100)throw new AutomaticRefundError('too_many_refund_candidates');
    }
   }
   intents=planned;
   return a;
  }};
  const verificationTime=()=>currentClock();
  const applying={applyObservedPage:(ledgers,at)=>{
   observations.applyObservedPage(ledgers,at);
   for(const item of intents){
    const prior=existing.get(item.refund.transactionHash,item.refund.operationIndex);
    if(prior){
     if(prior.request_digest!==item.digest||prior.amount_stroops!==item.refund.stroops)
      throw new AutomaticRefundError('operation_already_claimed');
    }else{
     credits.applyVerifiedInTransaction({digest:item.digest,refund:item.refund,at});
    }
    evidence.record({network:'testnet',transactionHash:item.refund.transactionHash,
      operationIndex:item.refund.operationIndex,digest:item.digest,ledgerSequence:item.ledgerSequence,
      ledgerHash:item.ledgerHash,primaryProvider:primary.id,secondaryProvider:secondary.id,verifiedAt:at});
   }
   matched=intents.length;
  }};
  const result=await runReconciliationBatch({
   source,checkpoints,observations:applying,startLedger,now:initial,
   clock:verificationTime,maxLedgers,leaseSeconds
  });
  return {...result,verifiedRefunds:result.status==='advanced'?matched:0,
   providerAgreement:'two_sources'};
 }finally{store.close();}
}
