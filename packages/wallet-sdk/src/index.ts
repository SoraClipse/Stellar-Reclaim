import {assertAccount, parseStroops, PASSPHRASE, type Network} from '../../core/src/index.ts';
import {assertDomain, validateChallenge, type WalletChallenge} from '../../auth/src/challenge.ts';
import {verifySep53AccountSignature} from '../../auth/src/sep53.ts';

export const WALLET_SDK_VERSION = 1 as const;
export type RecipientDecision = 'accept' | 'decline';
export type WalletSign = (message: Uint8Array) => Promise<string>;
export type Transport = (url: string, init: RequestInit) => Promise<Response>;
export type RequestSummary = Readonly<{
  digest: string; network: Network; transactionHash: string; operationIndex: number;
  requestedAmount: string; asset: {type:'native'} | {type:'credit';code:string;issuer:string};
  status: 'requested'|'expired'|'accept'|'decline'; expiresAt: number;
}>;
export type WalletAdapter = Readonly<{account: string; signMessage: WalletSign}>;
export class WalletSdkError extends Error {
  readonly code: 'incompatible_version'|'invalid_response'|'unauthorized'|'expired'|'replayed'|'request_failed'|'invalid_input'|'cancelled'|'network_error';
  readonly status?: number;
  constructor(code: WalletSdkError['code'], message: string, status?: number) {
    super(message); this.name='WalletSdkError'; this.code=code; this.status=status;
  }
}
export function requireWalletSdkVersion(version: unknown): asserts version is typeof WALLET_SDK_VERSION {
  if (version !== WALLET_SDK_VERSION) throw new WalletSdkError('incompatible_version','Unsupported wallet SDK protocol version');
}
function record(value: unknown): Record<string,unknown> {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new WalletSdkError('invalid_response','Expected JSON object');
  return value as Record<string,unknown>;
}
const HEX64=/^[0-9a-f]{64}$/;
function checkDigest(value:unknown): asserts value is string {
  if (typeof value!=='string'||!HEX64.test(value)) throw new WalletSdkError('invalid_response','Expected canonical SHA-256 digest');
}
function amount(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {parseStroops(value); return true;} catch {return false;}
}
function summary(raw: unknown, network: Network): RequestSummary {
  const x=record(raw);
  checkDigest(x.digest);
  if (x.network!==network || !HEX64.test(String(x.transactionHash)) || !Number.isSafeInteger(x.operationIndex) ||
      Number(x.operationIndex)<0 || Number(x.operationIndex)>=100 || !amount(x.requestedAmount) ||
      !['requested','expired','accept','decline'].includes(String(x.status)) ||
      !Number.isSafeInteger(x.expiresAt) || Number(x.expiresAt)<=0) {
    throw new WalletSdkError('invalid_response','Malformed recipient request summary');
  }
  const asset=record(x.asset);
  if (asset.type!=='native' && (asset.type!=='credit'||typeof asset.code!=='string'||!/^[A-Za-z0-9]{1,12}$/.test(asset.code)||typeof asset.issuer!=='string')) {
    throw new WalletSdkError('invalid_response','Invalid request asset');
  }
  if (asset.type==='credit') {
    try {if (asset.code === undefined || (asset.issuer as string).startsWith('M')) throw Error();assertAccount(asset.issuer as string);} catch {throw new WalletSdkError('invalid_response','Invalid asset issuer');}
  }
  return {
    digest:x.digest as string,network,transactionHash:x.transactionHash as string,
    operationIndex:x.operationIndex as number,requestedAmount:x.requestedAmount as string,
    asset:asset.type==='native'?{type:'native'}:{type:'credit',code:asset.code as string,issuer:asset.issuer as string},
    status:x.status as RequestSummary['status'],expiresAt:x.expiresAt as number
  };
}
function signingBytes(domain:string,network:Network,digest:string,decision:RecipientDecision,nonce:string):Uint8Array {
  return new TextEncoder().encode('stellar-reclaim.recipient-consent.v1\n'+PASSPHRASE[network]+'\n'+JSON.stringify({domain,network,digest,decision,nonce}));
}
function randomNonce():string {
  const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
function fail(status:number,body:unknown):WalletSdkError {
  const err=body && typeof body==='object' && !Array.isArray(body) ? (body as Record<string,unknown>).error : undefined;
  const code=typeof err==='string'?err:(err && typeof err==='object' ? (err as Record<string,unknown>).code:undefined);
  if (status===409) return new WalletSdkError('replayed','Request has already been decided or replayed',status);
  if (status===410) return new WalletSdkError('expired','Request expired',status);
  if (status===401||status===403) return new WalletSdkError('unauthorized','Authentication or signature rejected',status);
  return new WalletSdkError('request_failed',typeof code==='string'?code:'Request failed',status);
}
export interface WalletSdkOptions {
  origin:string;network:'testnet';wallet:WalletAdapter;fetch?:Transport;now?:()=>number;
}
/** Explicit wallet signer required. This SDK never requests transfers or access to secret keys. */
export function createWalletSdk(options: WalletSdkOptions) {
  const origin=assertDomain(options.origin);
  if(options.network!=='testnet')throw new WalletSdkError('incompatible_version','Only Testnet v2 is supported by the secure service');
  const network=options.network;
  try{assertAccount(options.wallet.account);}catch{throw new WalletSdkError('invalid_input','Invalid wallet account');}
  if(typeof options.wallet.signMessage!=='function')throw new WalletSdkError('invalid_input','Wallet signing callback required');
  const transport=options.fetch??fetch,clock=options.now??(()=>Math.floor(Date.now()/1000));
  let token: string|undefined,expiresAt=0;
  const seen=new Set<string>(),pending=new Set<string>();
  async function call(path:string,method:'GET'|'POST',body?:unknown,signal?:AbortSignal,authenticated=true):Promise<Record<string,unknown>> {
    if(signal?.aborted)throw new WalletSdkError('cancelled','Request cancelled');
    let response:Response;
    try {
      response=await transport(origin+path,{method,redirect:'error',credentials:'omit',signal,
        headers:{accept:'application/json',...(body!==undefined?{'content-type':'application/json'}:{}),
          ...(authenticated&&token?{authorization:'Bearer '+token}:{})},
        ...(body!==undefined?{body:JSON.stringify(body)}:{})});
    } catch(e) {
      if(signal?.aborted || (e instanceof Error&&e.name==='AbortError'))throw new WalletSdkError('cancelled','Request cancelled');
      throw new WalletSdkError('network_error','Cannot reach recipient request service');
    }
    if(!response.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw new WalletSdkError('invalid_response','Expected JSON API response');
    let data:unknown;
    try {
      const raw=await response.text();
      if(raw.length>65536)throw Error('oversized');
      data=JSON.parse(raw);
    } catch {throw new WalletSdkError('invalid_response','Invalid or oversized JSON response');}
    if(!response.ok)throw fail(response.status,data);
    if(signal?.aborted)throw new WalletSdkError('cancelled','Request cancelled');
    return record(data);
  }
  async function login(signal?:AbortSignal):Promise<void> {
    if(signal?.aborted)throw new WalletSdkError('cancelled','Request cancelled');
    if(token && clock()<expiresAt-30)return;
    token=undefined;expiresAt=0;
    const issued=await call('/v2/challenges','POST',{account:options.wallet.account,network},signal,false);
    let challenge:WalletChallenge;
    try {
      challenge=validateChallenge(issued.challenge as WalletChallenge,clock(),origin,network);
      requireWalletSdkVersion(challenge.version);
    } catch {throw new WalletSdkError('incompatible_version','Invalid or incompatible wallet challenge');}
    if(challenge.account!==options.wallet.account)throw new WalletSdkError('unauthorized','Challenge belongs to another account');
    const expected='stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify({
      version:challenge.version,domain:challenge.domain,network:challenge.network,
      networkPassphrase:challenge.networkPassphrase,account:challenge.account,
      nonce:challenge.nonce,issuedAt:challenge.issuedAt,expiresAt:challenge.expiresAt
    });
    // The service supplies the signing message; compare exact bytes before asking the wallet to sign.
    if(issued.message!==expected)throw new WalletSdkError('invalid_response','Challenge signing message mismatch');
    if(signal?.aborted)throw new WalletSdkError('cancelled','Request cancelled');
    const signature=await options.wallet.signMessage(new TextEncoder().encode(expected));
    if(signal?.aborted)throw new WalletSdkError('cancelled','Request cancelled');
    const auth=await call('/v2/auth','POST',{challenge,signature},signal,false);
    if(typeof auth.token!=='string'||!HEX64.test(auth.token)||auth.network!==network||auth.tokenType!=='Bearer'||
       !Number.isSafeInteger(auth.expiresIn)||Number(auth.expiresIn)<=0||Number(auth.expiresIn)>900)
      throw new WalletSdkError('invalid_response','Invalid authentication response');
    token=auth.token;expiresAt=clock()+(auth.expiresIn as number);
  }
  async function inbox(signal?:AbortSignal):Promise<RequestSummary[]> {
    await login(signal);
    const result=await call('/v2/inbox','GET',undefined,signal);
    if(!Array.isArray(result.requests)||result.requests.length>100)throw new WalletSdkError('invalid_response','Invalid inbox response');
    const summaries=result.requests.map(item=>summary(item,network));
    const digests=new Set(summaries.map(item=>item.digest));
    if(digests.size!==summaries.length)throw new WalletSdkError('invalid_response','Duplicated inbox entries');
    return summaries;
  }
  async function decide(request:RequestSummary,decision:RecipientDecision,signal?:AbortSignal):Promise<{digest:string;status:RecipientDecision;requiresSeparatePayment:true;refundVerified:false}> {
    if(signal?.aborted)throw new WalletSdkError('cancelled','Request cancelled');
    if(decision!=='accept'&&decision!=='decline')throw new WalletSdkError('invalid_input','Invalid decision');
    const valid=summary(request,network);
    if(valid.status!=='requested')throw new WalletSdkError('replayed','Only pending requests may be decided');
    if(clock()>=valid.expiresAt)throw new WalletSdkError('expired','Request expired');
    if(seen.has(valid.digest)||pending.has(valid.digest))throw new WalletSdkError('replayed','Decision already attempted for this request');
    pending.add(valid.digest);
    try {
      await login(signal);
      // The public inbox is a summary only. Do not claim it proves a signed request or ledger provenance.
      // A wallet UI must independently confirm the original payment before obtaining consent.
      const nonce=randomNonce();
      const payload=signingBytes(origin,network,valid.digest,decision,nonce);
      if(signal?.aborted)throw new WalletSdkError('cancelled','Request cancelled');
      const signature=await options.wallet.signMessage(payload);
      if(signal?.aborted)throw new WalletSdkError('cancelled','Request cancelled');
      const result=await call('/v2/decisions','POST',{digest:valid.digest,decision,nonce,signature},signal);
      checkDigest(result.digest);
      if(result.digest!==valid.digest||result.status!==decision||result.requiresSeparatePayment!==true||result.refundVerified!==false)
        throw new WalletSdkError('invalid_response','Invalid consent acknowledgement');
      seen.add(valid.digest);
      return {digest:valid.digest,status:decision,requiresSeparatePayment:true,refundVerified:false};
    } finally {pending.delete(valid.digest);}
  }
  return Object.freeze({version:WALLET_SDK_VERSION,account:options.wallet.account,network,
    login,inbox,decide,clearSession:()=>{token=undefined;expiresAt=0;}});
}
/** Minimal, provider-neutral wallet integration: inject your wallet's existing SEP-53 signer. */
export function sampleWalletAdapter(account:string,signMessage:WalletSign):WalletAdapter {
  return {account,signMessage};
}
/** Independent signature check for a full canonical recovery request when it is obtained out of band.
 * Do NOT confuse verified signatures with ledger verification or authenticated inbox summaries. */
export async function verifySignedRequestEnvelope(request:unknown,signature:string,account:string):Promise<boolean> {
  const {canonicalizeRecoveryRequest,requestSigningBytes}=await import('../../protocol/src/request.ts');
  const r=canonicalizeRecoveryRequest(request).request;
  if(r.originalSender!==account) return false;
  return verifySep53AccountSignature(account,signature,requestSigningBytes(r));
}
