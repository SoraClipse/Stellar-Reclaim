/** Typed, non-custodial V2 consumer API. Does not send transactions. */
import {assertDomain} from '../../auth/src/challenge.ts';
import {requestSigningBytes,canonicalizeRecoveryRequest,type RecoveryRequest} from '../../protocol/src/request.ts';
import {challengeSigningBytes,validateChallenge,type WalletChallenge} from '../../auth/src/challenge.ts';
import {PASSPHRASE,assertAccount} from '../../core/src/index.ts';
export {requestSigningBytes,canonicalizeRecoveryRequest,challengeSigningBytes,validateChallenge};
export {createWalletSdk,WalletSdkError,requireWalletSdkVersion,type WalletSdkOptions,
 type WalletAdapter,type Transport} from '../../wallet-sdk/src/index.ts';
export type {RecoveryRequest,WalletChallenge};
export const DEVELOPER_SDK_VERSION='0.1.0' as const;
export type WalletSigningPort=Readonly<{
 account:string;
 assertCurrent:(signal?:AbortSignal)=>Promise<{account:string;network:'testnet'}>;
 signMessage:(bytes:Uint8Array,signal?:AbortSignal)=>Promise<string>;
}>;
export type JsonTransport=(url:string,init:RequestInit)=>Promise<Response>;
export function canonicalRequestSignatureMessage(request:RecoveryRequest):Uint8Array{
 return requestSigningBytes(request);
}
export function canonicalConsentSignatureMessage({domain,digest,decision,nonce}:{
 domain:string;digest:string;decision:'accept'|'decline';nonce:string
}):Uint8Array{
 assertDomain(domain);
 if(!/^[a-f0-9]{64}$/.test(digest)||!/^[a-f0-9]{64}$/.test(nonce)||!['accept','decline'].includes(decision))
  throw new TypeError('Invalid consent identity');
 return new TextEncoder().encode('stellar-reclaim.recipient-consent.v1\n'+PASSPHRASE.testnet+'\n'+
  JSON.stringify({domain,network:'testnet',digest,decision,nonce}));
}
export function createDeveloperClient({origin,network,wallet,transport=fetch}:{
 origin:string;network:'testnet';wallet:WalletSigningPort;transport?:JsonTransport
}){
 assertDomain(origin);if(network!=='testnet')throw new TypeError('Testnet only');
 assertAccount(wallet.account);
 let epoch=0;
 async function assertWallet(signal?:AbortSignal){
  if(signal?.aborted)throw new Error('Cancelled');
  const actual=await wallet.assertCurrent(signal);
  if(actual.account!==wallet.account||actual.network!=='testnet')throw new Error('Wallet account or network changed');
  if(signal?.aborted)throw new Error('Cancelled');
 }
 async function fetchJson(method:'GET'|'POST',path:string,body?:unknown,signal?:AbortSignal){
  const observed=epoch;
  await assertWallet(signal);
  const response=await transport(origin+path,{method,redirect:'error',credentials:'omit',cache:'no-store',signal,
   headers:{accept:'application/json',...(body!==undefined?{'content-type':'application/json'}:{})},
   ...(body!==undefined?{body:JSON.stringify(body)}:{})});
  if(!response.ok)throw new Error('Service request rejected');
  if(!/^application\/json/i.test(response.headers.get('content-type')??''))throw new Error('Invalid API response');
  const text=await response.text();if(text.length>65536)throw new Error('Oversized response');
  const result:unknown=JSON.parse(text);
  await assertWallet(signal);
  if(observed!==epoch)throw new Error('Wallet session reset');
  return result;
 }
 return Object.freeze({network,version:DEVELOPER_SDK_VERSION,
  reset:()=>{epoch++;},
  health:(signal?:AbortSignal)=>fetchJson('GET','/health',undefined,signal),
  signing:{request:canonicalRequestSignatureMessage,consent:canonicalConsentSignatureMessage},
  sign:async(bytes:Uint8Array,signal?:AbortSignal)=>{
   const e=epoch;await assertWallet(signal);
   const signature=await wallet.signMessage(bytes,signal);
   await assertWallet(signal);if(e!==epoch)throw new Error('Wallet session reset');
   if(typeof signature!=='string'||signature.length<4)throw new Error('Invalid wallet signature');
   return signature;
  }
 });
}
