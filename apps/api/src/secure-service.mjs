/**
 * Testnet-first, non-custodial API. This is deliberately not a mainnet-ready
 * service: it will not send payments or accept unverified "refund" claims.
 */
import {randomBytes} from 'node:crypto';
import {RecoveryStorage} from './storage.mjs';
import {throttle} from './middleware/abuse.ts';
import {assertDomain, issueWalletChallenge, validateChallenge, challengeSigningBytes} from '../../../packages/auth/src/challenge.ts';
import {verifySep53AccountSignature} from '../../../packages/auth/src/sep53.ts';
import {canonicalizeRecoveryRequest, requestSigningBytes} from '../../../packages/protocol/src/request.ts';
import {verifyRecoveryRequest, RequestVerificationError} from '../../../packages/protocol/src/verify-request.ts';
import {PASSPHRASE} from '../../../packages/core/src/index.ts';
import {normalizePayment} from '../../../packages/ledger/src/normalize.ts';
import {matchVoluntaryRefund,RefundMatchError} from '../../../packages/ledger/src/refund-matcher.ts';
import {VerifiedRefundStore,RefundStoreError} from './refund-store.mjs';
import {ReconciliationEvidence} from './reconciliation-evidence.mjs';
import {corroboratePayment,ProviderDisagreement} from './provider-agreement.mjs';
import {StellarLedgerClient, LedgerError} from '../../../packages/ledger/src/client.ts';
import {NotificationSubscriptions,NotificationError} from './notifications/subscriptions.ts';
import {SessionLifecycle} from './session-lifecycle.mjs';
import {StructuredAuditLog} from './structured-audit.mjs';
import {AbusePolicy,AbusePolicyError} from './abuse-policy.mjs';
import {PrivacyControls,PrivacyError} from './privacy-controls.mjs';

const HEX64=/^[0-9a-f]{64}$/;
const errors=(status,code)=>Object.assign(new Error(code),{status,code});
const response=(status,body)=>new Response(JSON.stringify(body),{
 status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}
});
function onlyObject(x){if(!x||typeof x!=='object'||Array.isArray(x))throw errors(400,'invalid_request');return x;}
async function json(request){
 if(Number(request.headers.get('content-length'))>8192)throw errors(413,'request_too_large');
 const body=await request.text();
 if(new TextEncoder().encode(body).length>8192)throw errors(413,'request_too_large');
 try{return onlyObject(JSON.parse(body));}catch{throw errors(400,'invalid_json');}
}
export function decisionSigningBytes({domain,network,digest,decision,nonce}){
 if(!HEX64.test(digest)||!HEX64.test(nonce)||!['accept','decline'].includes(decision)||!PASSPHRASE[network])throw errors(400,'invalid_decision');
 return new TextEncoder().encode('stellar-reclaim.recipient-consent.v1\n'+PASSPHRASE[network]+'\n'+JSON.stringify({domain,network,digest,decision,nonce}));
}
/** A durable DB is mandatory. Mocked ledger clients are only allowed via dependency injection in tests. */
export function createSecureService({dbPath,origin,network='testnet',ledgerFactory=n=>new StellarLedgerClient(n),secondaryLedgerFactory=null,now=()=>Math.floor(Date.now()/1000),sharedLimiter=null}){
 if(!dbPath||dbPath===':memory:')throw new Error('RECLAIM_DB_PATH must be a durable SQLite file');
 assertDomain(origin);
 if(network!=='testnet')throw new Error('Only testnet is enabled until verified mainnet readiness');
 const db=new RecoveryStorage(dbPath);
 const verifiedRefunds=new VerifiedRefundStore(db.db);
 const refundEvidence=new ReconciliationEvidence(db.db);
 const notifications=new NotificationSubscriptions(db.db,origin,network);
 const sessions=new SessionLifecycle(db.db,{now});
 const audit=new StructuredAuditLog(db.db,{now});
 const abuse=new AbusePolicy(db.db,{now});
 const privacy=new PrivacyControls(db.db,{now});

 const receiptStmt=db.db.prepare(`SELECT r.digest,r.network,r.transaction_hash,r.operation_index,
   d.decision FROM recovery_requests r LEFT JOIN recipient_decisions d ON d.request_digest=r.digest
   WHERE r.digest=?`);
 const getRequest=db.db.prepare('SELECT digest,network,recipient,canonical_json,expires_at FROM recovery_requests WHERE digest=?');
 const listRequests=db.db.prepare(`SELECT r.digest,r.canonical_json,r.created_at,d.decision
  FROM recovery_requests r LEFT JOIN recipient_decisions d ON d.request_digest=r.digest
  WHERE r.recipient=? AND r.network=? ORDER BY r.created_at DESC LIMIT 100`);
 const limiter=(scope,identity,limit,window)=>{
  if(sharedLimiter){if(!sharedLimiter.check('secure:'+scope,String(identity),limit,window))throw errors(429,'rate_limited');}
  else throttle('secure:'+scope,identity,limit,window);
 };
 const principal=request=>{
  const match=/^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization')??'');
  if(!match)throw errors(401,'authentication_required');
  const row=sessions.authenticate(match[1],network,origin);
  if(!row||row.network!==network||row.origin!==origin)throw errors(401,'authentication_expired');
  limiter('session',row.account,90,60000);
  return row.account;
 };
 const handle=async request=>{
  try {
   const url=new URL(request.url);
   if(request.headers.get('origin') && request.headers.get('origin')!==origin)throw errors(403,'wrong_origin');
   if(request.method==='GET'&&url.pathname==='/health')return response(200,{status:'ok',network,storage:'sqlite',refundVerification:false});
   if(request.method==='POST'&&url.pathname==='/v2/challenges'){
    const body=await json(request);
    if(body.network!==network)throw errors(403,'wrong_network');
    const account=body.account;
    limiter('challenge',String(account),6,60000);
    const challenge=await issueWalletChallenge(db,{domain:origin,network,account,now:now()});
    const message=new TextDecoder().decode(challengeSigningBytes(challenge));
    return response(200,{challenge,message});
   }
   if(request.method==='POST'&&url.pathname==='/v2/auth'){
    const body=await json(request);
    const challenge=onlyObject(body.challenge);
    if(challenge.network!==network)throw errors(403,'wrong_network');
    limiter('auth',String(challenge.account),10,60000);
    let valid=false;
    try{
     validateChallenge(challenge,now(),origin,network);
     const message=challengeSigningBytes(challenge);
     valid=(await verifySep53AccountSignature(challenge.account,body.signature,message))
       && db.consumeChallenge(challenge,now());
    }catch{throw errors(401,'invalid_signature_or_replay');}
    if(!valid)throw errors(401,'invalid_signature_or_replay');
    const token=randomBytes(32).toString('hex');
    sessions.issue({token,account:challenge.account,network,origin,ttlSeconds:900});
    audit.record({action:'auth_issued',outcome:'ok'});
    return response(200,{token,tokenType:'Bearer',expiresIn:900,network});
   }
   if(request.method==='POST'&&url.pathname==='/v2/logout'){
    const account=principal(request);
    limiter('logout',account,10,60000);
    const token=/^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization')??'')?.[1];
    sessions.revoke({token,account,network,origin});
    audit.record({action:'logout',outcome:'ok'});
    return response(200,{revoked:true});
   }
   if(request.method==='POST'&&url.pathname==='/v2/requests'){
    const account=principal(request),body=await json(request);
    const signed=canonicalizeRecoveryRequest(body.request).request;
    if(signed.network!==network)throw errors(403,'wrong_network');
    if(signed.originalSender!==account)throw errors(403,'not_original_sender');
    limiter('request',account,12,3600000);
    if(abuse.isBlocked(signed.recipient,account))throw errors(403,'recipient_blocked_sender');
    const lookup=await ledgerFactory(network).lookup(signed.transactionHash);
    // Until the path-payment debit/credit identity has independent verification,
    // only direct classic payments are eligible for recovery requests.
    const payment=normalizePayment(lookup,signed.operationIndex);
    if(payment.type!=='payment')throw errors(422,'unsupported_payment_type');
    const saved=await verifyRecoveryRequest({request:signed,signature:body.signature,lookup,domain:origin,now:now(),store:db,signatureVerifier:verifySep53AccountSignature});
    audit.record({action:'request_created',outcome:'ok'});
    // The recovery request has already committed; do not report failure if the optional notice queue is unavailable.
    try{notifications.enqueue({recipient:signed.recipient,digest:saved.digest,now:now()});}
    catch{console.error('Notification enqueue unavailable; recovery request was saved');}
    return response(201,{digest:saved.digest,status:'requested',refundVerified:false});
   }
   if(request.method==='POST'&&url.pathname==='/v2/notifications/subscription'){
    const account=principal(request),body=await json(request);
    limiter('notification-subscription',account,12,3600000);
    return response(200,await notifications.change({account,proof:body.proof,signature:body.signature,now:now()}));
   }
   if(request.method==='GET'&&url.pathname==='/v2/notifications/subscription'){
    const account=principal(request);
    limiter('notification-status',account,30,60000);
    return response(200,notifications.status(account));
   }
   if(request.method==='GET'&&url.pathname==='/v2/notifications'){
    const account=principal(request);
    limiter('notification-poll',account,20,60000);
    return response(200,notifications.poll(account,now()));
   }
   if(request.method==='POST'&&url.pathname==='/v2/notifications/ack'){
    const account=principal(request),body=await json(request);
    limiter('notification-ack',account,30,60000);
    return response(200,notifications.acknowledge({account,id:body.id,receiptToken:body.receiptToken}));
   }
   if(request.method==='POST'&&url.pathname==='/v2/abuse/reports'){
    const actor=principal(request),body=await json(request);
    limiter('abuse-report',actor,10,3600000);
    return response(200,abuse.report({actor,digest:body.digest,reason:body.reason}));
   }
   if(request.method==='POST'&&url.pathname==='/v2/abuse/blocks'){
    const actor=principal(request),body=await json(request);
    limiter('recipient-block',actor,30,3600000);
    return response(200,abuse.setBlocked({actor,sender:body.sender,blocked:body.blocked}));
   }
   if(request.method==='GET'&&url.pathname==='/v2/privacy'){
    const actor=principal(request);return response(200,privacy.view({actor}));
   }
   if(request.method==='POST'&&url.pathname==='/v2/privacy/hide-history'){
    const actor=principal(request),body=await json(request);
    limiter('privacy',actor,20,3600000);
    return response(200,privacy.hideHistory({actor,hidden:body.hidden}));
   }
   if(request.method==='POST'&&url.pathname==='/v2/privacy/erase'){
    const actor=principal(request);limiter('privacy-erase',actor,5,3600000);
    return response(200,privacy.erasePresentationData({actor}));
   }
   if(request.method==='GET'&&url.pathname==='/v2/inbox'){
    const account=principal(request);
    limiter('inbox',account,30,60000);
    const rows=privacy.view({actor:account}).hideHistory?[]:abuse.filterInbox(account,listRequests.all(account,network));
    const requests=rows.map(row=>{
      const r=JSON.parse(row.canonical_json);
      return {digest:row.digest,network:r.network,transactionHash:r.transactionHash,operationIndex:r.operationIndex,requestedAmount:r.requestedAmount,asset:r.asset,
        status:row.decision??(now()>=r.expiresAt?'expired':'requested'),expiresAt:r.expiresAt};
    });
    return response(200,{requests});
   }
   if(request.method==='POST'&&url.pathname==='/v2/refunds'){
    const account=principal(request),body=await json(request);
    if(typeof body.digest!=='string'||!HEX64.test(body.digest)||
       typeof body.transactionHash!=='string'||!HEX64.test(body.transactionHash)||
       !Number.isSafeInteger(body.operationIndex)||body.operationIndex<0||body.operationIndex>=100)
      throw errors(400,'invalid_refund_reference');
    const row=getRequest.get(body.digest);
    if(!row||row.network!==network)throw errors(404,'not_found');
    const signedRequest=JSON.parse(row.canonical_json);
    if(![signedRequest.originalSender,signedRequest.recipient].includes(account))
      throw errors(404,'not_found');
    limiter('refund-proof',account,15,60000);
    if(signedRequest.transactionHash===body.transactionHash&&signedRequest.operationIndex===body.operationIndex)
      throw errors(422,'self_refund');
    // Both transactions must be verified against finalized Horizon operations.
    const client=ledgerFactory(network);
    const original=secondaryLedgerFactory
      ? await corroboratePayment(client,secondaryLedgerFactory(network),signedRequest.transactionHash,signedRequest.operationIndex)
      : normalizePayment(await client.lookup(signedRequest.transactionHash),signedRequest.operationIndex);
    if(original.type!=='payment')throw errors(422,'unsupported_payment_type');
    const observed=secondaryLedgerFactory
      ? await corroboratePayment(client,secondaryLedgerFactory(network),body.transactionHash,body.operationIndex)
      : normalizePayment(await client.lookup(body.transactionHash),body.operationIndex);
    const matched=matchVoluntaryRefund(original,observed,signedRequest.returnDestination);
    if(original.source!==signedRequest.originalSender||original.destination!==signedRequest.recipient||
       original.amount!==signedRequest.originalAmount||
       JSON.stringify(original.asset)!==JSON.stringify(signedRequest.asset))
      throw errors(422,'original_payment_mismatch');
    const progress=verifiedRefunds.apply({digest:body.digest,refund:{network,transactionHash:observed.transactionHash,
      operationIndex:observed.operationIndex,stroops:matched.amountStroops},at:now()});
    audit.record({action:'refund_verified',outcome:'ok'});
    return response(200,{digest:body.digest,...progress,providerAgreement:secondaryLedgerFactory?'two_sources':'single_source'});
   }
   if(request.method==='POST'&&url.pathname==='/v2/decisions'){
    const account=principal(request),body=await json(request);
    const {digest,decision,nonce,signature}=body;
    if(typeof digest!=='string'||!HEX64.test(digest))throw errors(400,'invalid_digest');
    const row=getRequest.get(digest);
    if(!row||row.recipient!==account||row.network!==network)throw errors(404,'not_found');
    if(row.expires_at<=now())throw errors(410,'request_expired');
    limiter('decision',account,20,60000);
    const bytes=decisionSigningBytes({domain:origin,network,digest,decision,nonce});
    if(!await verifySep53AccountSignature(account,signature,bytes))throw errors(401,'invalid_decision_signature');
    try{db.recordRecipientDecision({digest,recipient:account,decision,signature,signedAt:now()});}
    catch(e){if(/UNIQUE constraint failed/.test(String(e?.message)))throw errors(409,'decision_already_recorded');throw e;}
    audit.record({action:'consent_recorded',outcome:'ok'});
    return response(200,{digest,status:decision,requiresSeparatePayment:true,refundVerified:false});
   }
   const receipt=/^\/v2\/receipts\/([0-9a-f]{64})$/.exec(url.pathname);
   if(request.method==='GET'&&receipt){
    const row=receiptStmt.get(receipt[1]);
    if(!row)throw errors(404,'not_found');
    const progress=verifiedRefunds.progress(row.digest);
    return response(200,{digest:row.digest,...progress,
      corroboratedRefunds:refundEvidence.forRequest(row.digest),
      note:'Only independently matched finalized transfers count toward verified refunds. Consent alone is not payment.'});
   }
   throw errors(404,'not_found');
  } catch(e) {
   if(e?.status)return response(e.status,{error:e.code});
   if(e instanceof NotificationError)return response(e.code==='invalid_proof'?401:e.code==='not_subscribed'?403:409,{error:e.code});
   if(e instanceof AbusePolicyError)return response(e.code==='not_found'?404:400,{error:e.code});
   if(e instanceof PrivacyError)return response(400,{error:e.code});
   if(e instanceof RefundStoreError){
    return response(['duplicate_refund','overpayment','not_accepted'].includes(e.code)?409:e.code==='not_found'?404:400,{error:e.code});
   }
   if(e instanceof RefundMatchError)return response(422,{error:'refund_'+e.code});
   if(e instanceof ProviderDisagreement)return response(503,{error:'ledger_provider_disagreement'});
   if(e instanceof RequestVerificationError){
    const code=e.kind;return response(code==='replayed'?409:code==='unsupported'?422:code==='ledger_mismatch'?422:403,{error:code});
   }
   if(e instanceof LedgerError)return response(e.kind==='unavailable'?503:e.kind==='not_found'?404:422,{error:'ledger_'+e.kind});
   if(e instanceof TypeError||e instanceof RangeError)return response(400,{error:'invalid_input'});
   // Do not leak wallet identities, private notes, signatures, stack traces or database paths.
   return response(503,{error:'service_unavailable'});
  }
 };
 return {handle,close:()=>db.close(),storage:db};
}
