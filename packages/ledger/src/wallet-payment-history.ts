import {Networks,StrKey} from '@stellar/stellar-sdk';
import {formatStroops,parseStroops} from '../../core/src/index.ts';
import type {Asset} from './normalize.ts';
import {LedgerError} from './client.ts';

export interface HistoryPayment {transactionHash:string;operationIndex:number;operationId:string;source:string;destination:string;amount:string;asset:Asset;ledger:number}
export interface HistoryPage {account:string;network:'testnet';payments:HistoryPayment[];nextCursor:string|null}
export type HistoryTransport=(url:string,init:RequestInit)=>Promise<Response>;
const HORIZON='https://horizon-testnet.stellar.org';
const TOKEN=/^(?:0|[1-9][0-9]{0,39})$/;
const HEX=/^[0-9a-f]{64}$/;
function classic(a:string):string {if(typeof a!=='string'||!StrKey.isValidEd25519PublicKey(a))throw new TypeError('Classic Stellar G account required');return a;}
function obj(x:unknown):Record<string,unknown> {if(!x||typeof x!=='object'||Array.isArray(x))throw new LedgerError('malformed','Invalid Horizon object');return x as Record<string,unknown>;}
export function historyCursor(value:string|null):string|null {
 if(value===null||value==='')return null;
 if(typeof value!=='string'||!TOKEN.test(value))throw new TypeError('Invalid numeric history cursor');
 return value;
}
export class WalletPaymentHistory {
 private readonly transport:HistoryTransport;
 private readonly timeoutMs:number;
 constructor(transport:HistoryTransport=fetch,timeoutMs=7000){
  this.transport=transport;this.timeoutMs=timeoutMs;
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>20000)throw new TypeError('Invalid timeout budget');
 }
 private async get(path:string,signal?:AbortSignal):Promise<Record<string,unknown>>{
  const timeout=new AbortController();
  const abort=()=>timeout.abort();
  signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(abort,this.timeoutMs);
  try{
   if(signal?.aborted)throw new LedgerError('unavailable','History request cancelled');
   const res=await this.transport(HORIZON+path,{method:'GET',headers:{accept:'application/json'},redirect:'error',credentials:'omit',cache:'no-store',signal:timeout.signal});
   if(res.status!==200||!['application/json','application/hal+json'].includes((res.headers.get('content-type')??'').split(';')[0]!.trim()))
    throw new LedgerError('unavailable','History provider unavailable');
   if(Number(res.headers.get('content-length'))>262144)throw new LedgerError('malformed','History response too large');
   if(!res.body)throw new LedgerError('malformed','History response missing');
   const reader=res.body.getReader();let size=0;const chunks:Uint8Array[]=[];
   try{while(true){const {done,value}=await reader.read();if(done)break;if(value){size+=value.byteLength;if(size>262144)throw new LedgerError('malformed','History response too large');chunks.push(value);}}}
   finally{await reader.cancel().catch(()=>{});}
   const bytes=new Uint8Array(size);let position=0;for(const part of chunks){bytes.set(part,position);position+=part.length;}
   try{return obj(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));}
   catch{throw new LedgerError('malformed','Invalid history JSON');}
  }catch(e){if(e instanceof LedgerError)throw e;throw new LedgerError('unavailable','History network unavailable or timed out');}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
 }
 async list(account:string,cursor:string|null=null,limit=20,signal?:AbortSignal):Promise<HistoryPage>{
  classic(account);
  if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new TypeError('History limit must be 1..50');
  const after=historyCursor(cursor);
  const root=await this.get('/',signal);
  if(root.network_passphrase!==Networks.TESTNET)throw new LedgerError('network_mismatch','History network mismatch');
  const path='/accounts/'+account+'/payments?order=desc&limit='+limit+(after?'&cursor='+after:'');
  const page=await this.get(path,signal);
  const records=obj(page._embedded).records;
  if(!Array.isArray(records)||records.length>limit)throw new LedgerError('malformed','Invalid history payment page');
  const payments:HistoryPayment[]=[];const seen=new Set<string>();
  let last:bigint|null=null;
  for(const raw of records){
   const row=obj(raw);const token=row.paging_token;
   if(typeof token!=='string'||!TOKEN.test(token))throw new LedgerError('malformed','Invalid paging token');
   const n=BigInt(token);
   if((after!==null&&n>=BigInt(after))||(last!==null&&n>=last))throw new LedgerError('malformed','Nondecreasing history cursor');
   last=n;
   if(row.type!=='payment'||row.transaction_successful!==true)continue;
   if(typeof row.from!=='string'||typeof row.to!=='string'||row.from_muxed||row.to_muxed||row.source_account_muxed)continue;
   classic(row.from);classic(row.to);
   if(row.from!==account&&row.to!==account)throw new LedgerError('malformed','Cross-account payment');
   if(typeof row.transaction_hash!=='string'||!HEX.test(row.transaction_hash)||typeof row.id!=='string'||
      typeof row.amount!=='string'||!Number.isSafeInteger(row.ledger)||Number(row.ledger)<1)
      throw new LedgerError('malformed','Missing payment identity');
   const asset:Asset=row.asset_type==='native'?{type:'native'}:
     (row.asset_type==='credit_alphanum4'||row.asset_type==='credit_alphanum12')&&typeof row.asset_code==='string'&&
      /^[A-Za-z0-9]{1,12}$/.test(row.asset_code)&&typeof row.asset_issuer==='string'?
      {type:'credit',code:row.asset_code,issuer:classic(row.asset_issuer)}:
      (()=>{throw new LedgerError('malformed','Invalid history asset');})();
   const amount=formatStroops(parseStroops(row.amount));
   const index=row.transaction_operation_index;
   if(!Number.isSafeInteger(index)||Number(index)<0||Number(index)>=100)throw new LedgerError('malformed','Missing operation index');
   const key=row.transaction_hash+':'+index;
   if(seen.has(key))throw new LedgerError('malformed','Duplicate operation');
   seen.add(key);
   payments.push({transactionHash:row.transaction_hash,operationIndex:index as number,operationId:row.id,source:row.from,destination:row.to,amount,asset,ledger:row.ledger as number});
  }
  return {account,network:'testnet',payments,nextCursor:records.length===limit&&last!==null?last.toString():null};
 }
}
