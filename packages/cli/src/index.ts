import {assertAccount,decodeAccount,formatStroops,parseStroops,PASSPHRASE,type Network} from '../../core/src/index.ts';
import {verifyAccountSignature} from '../../auth/src/crypto.ts';
import {assertDomain} from '../../auth/src/challenge.ts';
import {canonicalizeRecoveryRequest,recoveryRequestDigest,requestSigningBytes,type RecoveryAsset} from '../../protocol/src/request.ts';

/** Attestations are signed assertions, not independently observed ledger receipts. */
export type ReceiptAttestation=Readonly<{
 version:1;domain:string;network:Network;requestDigest:string;transactionHash:string;
 operationIndex:number;sender:string;destination:string;asset:RecoveryAsset;
 amount:string;observedAt:number;
}>;
export type SignedReceipt=Readonly<{attestation:ReceiptAttestation;signature:string}>;
export type OfflineEnvelope=Readonly<{request:unknown;signature:string;receipts?:SignedReceipt[]}>;
export type OfflineResult=Readonly<{
 ok:true;mode:'offline';network:Network;domain:string;requestDigest:string;
 requestSignatureValid:true;receiptAttestationsVerified:number;attestedAmountStroops:string;
 ledgerFinalityVerified:false;refundSettled:false;
 notice:string;
}>;
export type VerificationCode='invalid_input'|'invalid_signature'|'expired'|'scope_mismatch'|'unsupported'|'invalid_attestation';
export class OfflineVerificationError extends Error {
 readonly code:VerificationCode;
 constructor(code:VerificationCode,message:string){super(message);this.name='OfflineVerificationError';this.code=code;}
}
const RECEIPT_KEYS=['version','domain','network','requestDigest','transactionHash','operationIndex','sender','destination','asset','amount','observedAt'];
const MAX_SIGNED_RECEIPTS=20;
const NOTICE='Signatures and attestations verified offline; Stellar transaction finality and actual refund settlement NOT verified.';
function record(value:unknown):value is Record<string,unknown> {return !!value&&typeof value==='object'&&!Array.isArray(value);}
function exactKeys(value:unknown,keys:string[]):asserts value is Record<string,unknown> {
 if(!record(value)||Object.keys(value).sort().join('|')!==[...keys].sort().join('|'))throw new TypeError('Unexpected or missing verification fields');
}
function canonicalAsset(value:unknown):RecoveryAsset {
 if(!record(value))throw new TypeError('Invalid receipt asset');
 if(value.type==='native'){exactKeys(value,['type']);return {type:'native'};}
 exactKeys(value,['type','code','issuer']);
 if(value.type!=='credit'||typeof value.code!=='string'||!/^[A-Za-z0-9]{1,12}$/.test(value.code)||typeof value.issuer!=='string')throw new TypeError('Invalid receipt credit asset');
 const issuer=assertAccount(value.issuer);
 if(decodeAccount(issuer).muxed)throw new TypeError('Receipt asset issuer must be a classic account');
 return {type:'credit',code:value.code,issuer};
}
/** Deterministic field ordering; rejects noncanonical amounts and unknown fields. */
export function canonicalizeReceiptAttestation(raw:unknown):{attestation:ReceiptAttestation;json:string}{
 const encoded=JSON.stringify(raw);
 if(typeof encoded!=='string'||new TextEncoder().encode(encoded).byteLength>2048)throw new TypeError('Oversized receipt attestation');
 exactKeys(raw,RECEIPT_KEYS);
 if(raw.version!==1||(raw.network!=='testnet'&&raw.network!=='public')||typeof raw.requestDigest!=='string'||!/^[0-9a-f]{64}$/.test(raw.requestDigest)||
    typeof raw.transactionHash!=='string'||!/^[0-9a-f]{64}$/.test(raw.transactionHash)||!Number.isSafeInteger(raw.operationIndex)||
    (raw.operationIndex as number)<0||(raw.operationIndex as number)>=100||typeof raw.sender!=='string'||typeof raw.destination!=='string'||
    typeof raw.amount!=='string'||!Number.isSafeInteger(raw.observedAt)||(raw.observedAt as number)<0)throw new TypeError('Invalid receipt attestation fields');
 const amt=raw.amount as string;
 if(formatStroops(parseStroops(amt))!==amt)throw new TypeError('Noncanonical receipt amount');
 const attestation:ReceiptAttestation={version:1,domain:assertDomain(raw.domain as string),network:raw.network as Network,
  requestDigest:raw.requestDigest as string,transactionHash:raw.transactionHash as string,operationIndex:raw.operationIndex as number,
  sender:assertAccount(raw.sender as string),destination:assertAccount(raw.destination as string),asset:canonicalAsset(raw.asset),
  amount:amt,observedAt:raw.observedAt as number};
 return {attestation,json:JSON.stringify(attestation)};
}
export function receiptSigningBytes(raw:unknown):Uint8Array {
 const {attestation,json}=canonicalizeReceiptAttestation(raw);
 return new TextEncoder().encode('stellar-reclaim.receipt-attestation.v1\n'+PASSPHRASE[attestation.network]+'\n'+json);
}
async function validSignature(account:string,signature:unknown,bytes:Uint8Array):Promise<boolean>{
 if(typeof signature!=='string')return false;
 try{return await verifyAccountSignature(account,signature,bytes);}catch{return false;}
}
export async function verifyOfflineEnvelope(raw:unknown,context:{domain:string;network:Network;now:number}):Promise<OfflineResult>{
 try{
  assertDomain(context.domain);
  if(context.network!=='testnet'&&context.network!=='public'||!Number.isSafeInteger(context.now)||context.now<0)throw new TypeError('Explicit valid network and unix timestamp required');
  if(!record(raw))throw new TypeError('Expected an envelope object');
  exactKeys(raw,Object.hasOwn(raw,'receipts')?['request','signature','receipts']:['request','signature']);
  if(typeof raw.signature!=='string'||(raw.receipts!==undefined&&(!Array.isArray(raw.receipts)||raw.receipts.length>MAX_SIGNED_RECEIPTS)))throw new TypeError('Invalid verification envelope');
  const {request}=canonicalizeRecoveryRequest(raw.request);
  if(request.network!==context.network||request.domain!==context.domain)throw new OfflineVerificationError('scope_mismatch','Recovery request domain or network mismatch');
  if(context.now<request.issuedAt-30||context.now>=request.expiresAt)throw new OfflineVerificationError('expired','Recovery request is not currently valid');
  if(decodeAccount(request.originalSender).muxed)throw new OfflineVerificationError('unsupported','Muxed original sender cannot prove subaccount ownership');
  if(!await validSignature(request.originalSender,raw.signature,requestSigningBytes(request)))throw new OfflineVerificationError('invalid_signature','Invalid original sender signature');
  const digest=await recoveryRequestDigest(request);
  const receipts=raw.receipts??[];
  let amount=0n;
  const seen=new Set<string>();
  for(const item of receipts){
   exactKeys(item,['attestation','signature']);
   const {attestation}=canonicalizeReceiptAttestation(item.attestation);
   if(attestation.domain!==request.domain||attestation.network!==request.network)throw new OfflineVerificationError('scope_mismatch','Receipt attestation domain or network mismatch');
   if(attestation.requestDigest!==digest||attestation.sender!==request.recipient||attestation.destination!==request.returnDestination||
      JSON.stringify(attestation.asset)!==JSON.stringify(request.asset)||attestation.observedAt<request.issuedAt||attestation.observedAt>context.now+30||
      (attestation.transactionHash===request.transactionHash&&attestation.operationIndex===request.operationIndex))throw new OfflineVerificationError('invalid_attestation','Receipt attestation does not match the recovery request');
   if(decodeAccount(attestation.sender).muxed)throw new OfflineVerificationError('unsupported','Muxed receipt signer cannot prove subaccount ownership');
   const key=attestation.network+':'+attestation.transactionHash+':'+attestation.operationIndex;
   if(seen.has(key))throw new OfflineVerificationError('invalid_attestation','Duplicate receipt operation');
   seen.add(key);
   if(!await validSignature(attestation.sender,item.signature,receiptSigningBytes(attestation)))throw new OfflineVerificationError('invalid_signature','Invalid receipt signer signature');
   amount+=parseStroops(attestation.amount);
   if(amount>parseStroops(request.requestedAmount))throw new OfflineVerificationError('invalid_attestation','Attested amount exceeds the requested amount');
  }
  return {ok:true,mode:'offline',network:request.network,domain:request.domain,requestDigest:digest,
   requestSignatureValid:true,receiptAttestationsVerified:receipts.length,attestedAmountStroops:amount.toString(),
   ledgerFinalityVerified:false,refundSettled:false,notice:NOTICE};
 }catch(e){
  if(e instanceof OfflineVerificationError)throw e;
  throw new OfflineVerificationError('invalid_input','Malformed or noncanonical verification input');
 }
}
