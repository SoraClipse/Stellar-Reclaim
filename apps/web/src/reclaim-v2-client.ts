import {TESTNET_PASSPHRASE,randomHex,decodeClassicAccount} from './freighter-client.ts';
import type {BrowserSigningWallet} from './wallet-capability.ts';
export interface DirectPayment {
  transactionHash:string;operationIndex:number;source:string;destination:string;
  amount:string;asset:{type:'native'}|{type:'credit';code:string;issuer:string};
}
export interface InboxSummary {
  digest:string;network:'testnet';transactionHash:string;operationIndex:number;requestedAmount:string;
  asset:DirectPayment['asset'];status:'requested'|'expired'|'accept'|'decline';expiresAt:number;
}
const HEX=/^[a-f0-9]{64}$/;
const parseAmount=(v:string):bigint=>{
  if(!/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,7})?$/.test(v))throw Error('Invalid decimal amount');
  const [whole,fraction='']=v.split('.');
  const stroops=BigInt(whole!)*10000000n+BigInt(fraction.padEnd(7,'0'));
  if(stroops<1n||stroops>9223372036854775807n)throw Error('Amount outside the Stellar limit');
  return stroops;
};
export function exactAmount(value:string):string {
  const n=parseAmount(value);
  const fraction=(n%10000000n).toString().padStart(7,'0').replace(/0+$/,'');
  return (n/10000000n).toString()+(fraction?'.'+fraction:'');
}
function record(value:unknown):Record<string,any>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid service response');
  return value as Record<string,any>;
}
function readHash(value:string):string{
  if(typeof value!=='string'||!HEX.test(value.toLowerCase()))throw Error('Invalid transaction reference');
  return value.toLowerCase();
}
function account(value:string):string{decodeClassicAccount(value);return value;}
/** Never submits a payment; queries only completed Stellar Testnet transactions. */
export async function inspectTestnetPayment(hash:string,index:number,transport:typeof fetch=fetch,signal?:AbortSignal):Promise<DirectPayment>{
  const id=readHash(hash);
  if(!Number.isSafeInteger(index)||index<0||index>=100)throw Error('Invalid payment operation index');
  const base='https://horizon-testnet.stellar.org';
  const get=async(path:string):Promise<Record<string,any>>=>{
    if(signal?.aborted)throw Error('Cancelled');
    const res=await transport(base+path,{method:'GET',headers:{accept:'application/json'},redirect:'error',credentials:'omit',cache:'no-store',signal});
    if(!res.ok||!res.headers.get('content-type')?.startsWith('application/json'))throw Error('Testnet payment lookup unavailable');
    const text=await res.text();if(text.length>262144)throw Error('Oversized Testnet response');
    return record(JSON.parse(text));
  };
  const root=await get('/');
  if(root.network_passphrase!==TESTNET_PASSPHRASE)throw Error('Testnet network mismatch');
  const tx=await get('/transactions/'+id);
  if(tx.hash!==id||tx.successful!==true||!Number.isSafeInteger(tx.ledger)||tx.ledger<=0||
    !Number.isSafeInteger(tx.operation_count)||tx.operation_count<1||tx.operation_count>100)
    throw Error('Transaction was not finalized successfully');
  const page=await get('/transactions/'+id+'/operations?limit=100');
  const rows=page?._embedded?.records;
  if(!Array.isArray(rows)||rows.length!==tx.operation_count||index>=rows.length)throw Error('Incomplete operation evidence');
  const op=record(rows[index]);
  if(op.type!=='payment'||op.transaction_hash!==id||op.transaction_successful!==true||
    typeof op.from!=='string'||typeof op.to!=='string'||typeof op.amount!=='string'||
    op.to_muxed||op.from_muxed||op.source_account_muxed)
    throw Error('Only finalized direct classic payments are supported');
  const source=account(op.from),destination=account(op.to);
  const value=exactAmount(op.amount);
  let asset:DirectPayment['asset'];
  if(op.asset_type==='native')asset={type:'native'};
  else if((op.asset_type==='credit_alphanum4'||op.asset_type==='credit_alphanum12')&&
      /^[A-Za-z0-9]{1,12}$/.test(op.asset_code)&&typeof op.asset_issuer==='string'){
    asset={type:'credit',code:op.asset_code,issuer:account(op.asset_issuer)};
  }else throw Error('Unsupported payment asset');
  if(signal?.aborted)throw Error('Cancelled');
  return {transactionHash:id,operationIndex:index,source,destination,amount:value,asset};
}
export function requestMessage(origin:string,accountId:string,payment:DirectPayment,requested:string,now:number,nonce:string){
  if(!HEX.test(nonce)||!Number.isSafeInteger(now)||now<=0)throw Error('Invalid request context');
  const url=new URL(origin);
  if(url.origin!==origin||(!['http:','https:'].includes(url.protocol)||(url.protocol==='http:'&&!['localhost','127.0.0.1'].includes(url.hostname))))
    throw Error('Secure recovery request origin required');
  if(accountId!==payment.source)throw Error('Only the sender may request a return');
  const requestedAmount=exactAmount(requested);
  if(parseAmount(requestedAmount)>parseAmount(payment.amount))throw Error('Requested amount exceeds original payment');
  const request={
    version:1 as const,domain:origin,network:'testnet' as const,transactionHash:payment.transactionHash,
    operationIndex:payment.operationIndex,originalSender:accountId,recipient:payment.destination,
    asset:payment.asset,originalAmount:payment.amount,requestedAmount,returnDestination:accountId,
    nonce,issuedAt:now,expiresAt:now+3600
  };
  return {request,bytes:new TextEncoder().encode('stellar-reclaim.recovery-request.v1\n'+TESTNET_PASSPHRASE+'\n'+JSON.stringify(request))};
}
const authPayload=(value:any):string=>'stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify({
  version:value.version,domain:value.domain,network:value.network,networkPassphrase:value.networkPassphrase,
  account:value.account,nonce:value.nonce,issuedAt:value.issuedAt,expiresAt:value.expiresAt
});
const consentBytes=(domain:string,digest:string,decision:'accept'|'decline',nonce:string)=>
  new TextEncoder().encode('stellar-reclaim.recipient-consent.v1\n'+TESTNET_PASSPHRASE+'\n'+
    JSON.stringify({domain,network:'testnet',digest,decision,nonce}));
export class ReclaimApi {
  private token:string|null=null;
  private expires=0;
  private readonly transport:typeof fetch;
  readonly origin:string;
  readonly wallet:BrowserSigningWallet;
  constructor(origin:string,wallet:BrowserSigningWallet,transport:typeof fetch=(input,init)=>globalThis.fetch(input,init)){
    this.origin=origin;this.wallet=wallet;
    const url=new URL(origin);
    if(url.origin!==origin||(!['http:','https:'].includes(url.protocol)||(url.protocol==='http:'&&!['127.0.0.1','localhost'].includes(url.hostname))))
      throw Error('Secure API origin required');
    this.transport=transport;
  }
  clear():void{this.token=null;this.expires=0;}
  private async call(method:'GET'|'POST',path:string,body?:object,signal?:AbortSignal,auth=true):Promise<Record<string,any>>{
    if(signal?.aborted)throw Error('Cancelled');
    await this.wallet.assertCurrent();
    if(signal?.aborted)throw Error('Cancelled');
    const response=await this.transport(this.origin+path,{
      method,redirect:'error',credentials:'omit',cache:'no-store',signal,
      headers:{accept:'application/json',...(body?{'content-type':'application/json'}:{}),
        ...(auth&&this.token?{authorization:'Bearer '+this.token}:{})},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    if(signal?.aborted)throw Error('Cancelled');
    if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))
      throw Error('Invalid API content type');
    const raw=await response.text();
    if(raw.length>65536)throw Error('Oversized API response');
    const result=record(JSON.parse(raw));
    // Untrusted remote errors must never be echoed (tokens and private metadata).
    if(!response.ok){
      if(response.status===401||response.status===403)this.clear();
      throw Error('API rejected '+response.status);
    }
    await this.wallet.assertCurrent();
    if(signal?.aborted)throw Error('Cancelled');
    return result;
  }
  async authenticate(signal?:AbortSignal):Promise<void>{
    if(this.token&&Math.floor(Date.now()/1000)<this.expires-30){await this.wallet.assertCurrent();return;}
    this.clear();
    const issued=await this.call('POST','/v2/challenges',{account:this.wallet.account,network:'testnet'},signal,false);
    const c=record(issued.challenge);
    const now=Math.floor(Date.now()/1000);
    if(c.version!==1||c.domain!==this.origin||c.network!=='testnet'||c.networkPassphrase!==TESTNET_PASSPHRASE||
      c.account!==this.wallet.account||!HEX.test(c.nonce)||!Number.isSafeInteger(c.issuedAt)||
      !Number.isSafeInteger(c.expiresAt)||c.expiresAt<=now||c.issuedAt>now+30||
      c.expiresAt-c.issuedAt>300||issued.message!==authPayload(c))throw Error('Invalid wallet challenge');
    const signature=await this.wallet.sign(new TextEncoder().encode(issued.message),signal);
    const auth=await this.call('POST','/v2/auth',{challenge:c,signature},signal,false);
    if(!HEX.test(auth.token)||auth.tokenType!=='Bearer'||auth.network!=='testnet'||
      !Number.isSafeInteger(auth.expiresIn)||auth.expiresIn<1||auth.expiresIn>900)
      throw Error('Invalid authenticated session');
    if(signal?.aborted)throw Error('Cancelled');
    await this.wallet.assertCurrent();
    if(signal?.aborted)throw Error('Cancelled');
    this.token=auth.token;this.expires=Math.floor(Date.now()/1000)+auth.expiresIn;
  }
  get sessionExpiresAt():number|null{return this.token?this.expires:null;}
  async request(payment:DirectPayment,amount:string,signal?:AbortSignal):Promise<string>{
    if(payment.source!==this.wallet.account)throw Error('The sender wallet does not own this payment');
    await this.authenticate(signal);
    const {request,bytes}=requestMessage(this.origin,this.wallet.account,payment,amount,Math.floor(Date.now()/1000),randomHex());
    const signature=await this.wallet.sign(bytes,signal);
    if(Math.floor(Date.now()/1000)>=request.expiresAt)throw Error('Recovery request expired');
    if(signal?.aborted)throw Error('Cancelled');
    const receipt=await this.call('POST','/v2/requests',{request,signature},signal);
    if(!HEX.test(receipt.digest)||receipt.status!=='requested'||receipt.refundVerified!==false)throw Error('Invalid request receipt');
    return receipt.digest;
  }
  async inbox(signal?:AbortSignal):Promise<InboxSummary[]>{
    await this.authenticate(signal);
    const response=await this.call('GET','/v2/inbox',undefined,signal);
    if(!Array.isArray(response.requests)||response.requests.length>100)throw Error('Invalid inbox response');
    const seen=new Set<string>();
    return response.requests.map((raw:unknown)=>{
      const item=record(raw);
      if(item.network!=='testnet'||typeof item.digest!=='string'||!HEX.test(item.digest)||seen.has(item.digest)||
        typeof item.transactionHash!=='string'||!HEX.test(item.transactionHash)||!Number.isSafeInteger(item.operationIndex)||
        item.operationIndex<0||item.operationIndex>=100||
        !['requested','expired','accept','decline'].includes(item.status)||
        !Number.isSafeInteger(item.expiresAt)||item.expiresAt<=0)throw Error('Invalid inbox entry');
      if(typeof item.requestedAmount!=='string')throw Error('Invalid inbox amount');
      exactAmount(item.requestedAmount);
      if(item.asset?.type!=='native'&&!(item.asset?.type==='credit'&&
        /^[A-Za-z0-9]{1,12}$/.test(item.asset.code)&&typeof item.asset.issuer==='string'))throw Error('Invalid inbox asset');
      if(item.asset.type==='credit')account(item.asset.issuer);
      seen.add(item.digest);
      return {digest:item.digest,network:'testnet',transactionHash:item.transactionHash,operationIndex:item.operationIndex,
        requestedAmount:item.requestedAmount,asset:item.asset,status:item.status,expiresAt:item.expiresAt} as InboxSummary;
    });
  }
  async decide(item:InboxSummary,decision:'accept'|'decline',signal?:AbortSignal):Promise<void>{
    if(item.status!=='requested'||item.expiresAt<=Math.floor(Date.now()/1000))throw Error('This request cannot be decided');
    if(typeof item.digest!=='string'||!HEX.test(item.digest)||!['accept','decline'].includes(decision))throw Error('Invalid recipient decision');
    await this.authenticate(signal);
    // Never sign consent until the recipient's on-ledger payment has been independently checked.
    const payment=await inspectTestnetPayment(item.transactionHash,item.operationIndex,this.transport,signal);
    if(payment.destination!==this.wallet.account||
      JSON.stringify(payment.asset)!==JSON.stringify(item.asset)||
      parseAmount(item.requestedAmount)>parseAmount(payment.amount))throw Error('Payment does not match this recipient');
    const nonce=randomHex();
    const signature=await this.wallet.sign(consentBytes(this.origin,item.digest,decision,nonce),signal);
    if(signal?.aborted)throw Error('Cancelled');
    const reply=await this.call('POST','/v2/decisions',{digest:item.digest,decision,nonce,signature},signal);
    if(reply.digest!==item.digest||reply.status!==decision||reply.refundVerified!==false||
      reply.requiresSeparatePayment!==true)throw Error('Invalid consent response');
  }
  async refund(digest:string,hash:string,index:number,signal?:AbortSignal):Promise<Record<string,any>>{
    if(typeof digest!=='string'||!HEX.test(digest)||!Number.isSafeInteger(index)||index<0||index>99)throw Error('Invalid refund reference');
    await this.authenticate(signal);
    return this.call('POST','/v2/refunds',{digest,transactionHash:readHash(hash),operationIndex:index},signal);
  }
  async receipt(digest:string,signal?:AbortSignal):Promise<Record<string,any>>{
    if(typeof digest!=='string'||!HEX.test(digest))throw Error('Invalid receipt digest');
    await this.authenticate(signal);
    return this.call('GET','/v2/receipts/'+digest,undefined,signal);
  }
}
