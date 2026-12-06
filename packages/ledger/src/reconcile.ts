import {PASSPHRASE} from '../../core/src/index.ts';
import {StellarLedgerClient, isTrustedPublicHorizonOrigin, type FetchLike} from './client.ts';
import {normalizePayment, type Payment} from './normalize.ts';

const HASH = /^[0-9a-f]{64}$/;
const CURSOR = /^[1-9][0-9]*$/;
export type LedgerFrame = Readonly<{sequence:number;hash:string;previousHash:string;payments:readonly Payment[]}>;
export type LedgerPage = Readonly<{ledgers:readonly LedgerFrame[];head:number}>;
export type ReconciliationErrorCode = 'invalid_config'|'provider_error'|'provider_rewind'|'ledger_gap'|'ledger_reordered'|'ledger_fork'|'incomplete_page'|'invalid_operation';
export class ReconciliationError extends Error {
  readonly code:ReconciliationErrorCode;
  constructor(code:ReconciliationErrorCode,message:string){super(message);this.name='ReconciliationError';this.code=code;}
}
export interface LedgerPageSource {
  readAfter(sequence:number,limit:number):Promise<LedgerPage>;
}
export interface ReconcileCheckpointStore {
  acquire(network:'testnet',now:number,duration:number): {token:string;cursor:string|null;hash:string|null;expiresAt:number}|null;
  commitPage(network:'testnet',token:string,expectedCursor:string|null,nextCursor:string,nextHash:string,now:number,apply:()=>void):string;
  release(network:'testnet',token:string,now:number):boolean;
}
export interface LedgerObservationStore {
  /** Called synchronously inside the same SQLite transaction as the fenced checkpoint. */
  applyObservedPage(ledgers:readonly LedgerFrame[],at:number):void;
}
const validSequence=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>0;
function requireFrame(frame:LedgerFrame):void {
  if(!validSequence(frame.sequence)||!HASH.test(frame.hash)||!HASH.test(frame.previousHash)||!Array.isArray(frame.payments))
    throw new ReconciliationError('incomplete_page','Incomplete ledger header');
  const keys=new Set<string>();
  for(const p of frame.payments){
    if(p.network!=='testnet'||p.type!=='payment'||!HASH.test(p.transactionHash)||!Number.isSafeInteger(p.operationIndex)||p.operationIndex<0||!p.stroops||!/^[1-9][0-9]*$/.test(p.stroops))
      throw new ReconciliationError('invalid_operation','Unverified or invalid observed payment');
    const key=String(p.transactionHash)+':'+p.operationIndex;
    if(keys.has(key))throw new ReconciliationError('invalid_operation','Duplicate payment within one ledger');
    keys.add(key);
  }
}
/** Bounded one-page execution. A new call resumes at the durable checkpoint.
 * Observation is NOT refund verification or consent; no account balance is changed.
 */
export async function runReconciliationBatch(input:{source:LedgerPageSource;checkpoints:ReconcileCheckpointStore;observations:LedgerObservationStore;
  startLedger:number;now:number;clock?:()=>number;maxLedgers?:number;leaseSeconds?:number}):Promise<{status:'busy'|'idle'|'advanced';cursor:string|null;ledgers:number;payments:number}> {
  const {source,checkpoints,observations}=input;
  const max=input.maxLedgers??5,leaseSeconds=input.leaseSeconds??60;
  if(!validSequence(input.startLedger)||!Number.isSafeInteger(input.now)||input.now<0||!Number.isSafeInteger(max)||max<1||max>10||
    !Number.isSafeInteger(leaseSeconds)||leaseSeconds<5||leaseSeconds>300)
    throw new ReconciliationError('invalid_config','Invalid bounded reconciliation settings');
  const lease=checkpoints.acquire('testnet',input.now,leaseSeconds);
  if(!lease)return {status:'busy',cursor:null,ledgers:0,payments:0};
  try{
    if(lease.cursor!==null&&(!CURSOR.test(lease.cursor)||!Number.isSafeInteger(Number(lease.cursor))))
      throw new ReconciliationError('invalid_config','Checkpoint cursor cannot be represented safely');
    const after=lease.cursor===null?input.startLedger-1:Number(lease.cursor);
    if(after<input.startLedger-1)throw new ReconciliationError('invalid_config','Start ledger exceeds the persisted checkpoint range');
    if(lease.cursor!==null&&!lease.hash)throw new ReconciliationError('invalid_config','Legacy checkpoint has no ledger hash; reverify from a trusted anchor');
    const page=await source.readAfter(after,max);
    if(!validSequence(page.head)||page.head<after)
      throw new ReconciliationError('provider_rewind','Horizon head regressed behind persisted checkpoint');
    if(!Array.isArray(page.ledgers)||page.ledgers.length>max)
      throw new ReconciliationError('incomplete_page','Unbounded or invalid ledger page');
    if(page.head>after&&page.ledgers.length===0)
      throw new ReconciliationError('ledger_gap','Nonempty ledger range returned an empty page');
    if(page.ledgers.length===0)return {status:'idle',cursor:lease.cursor,ledgers:0,payments:0};
    let expect=after+1,previousHash=lease.hash;
    for(const ledger of page.ledgers){
      requireFrame(ledger);
      if(ledger.sequence<expect)throw new ReconciliationError('ledger_reordered','Replayed or out-of-order ledger');
      if(ledger.sequence>expect)throw new ReconciliationError('ledger_gap','Missing ledger '+expect);
      if(ledger.sequence>page.head)throw new ReconciliationError('incomplete_page','Ledger beyond verified Horizon head');
      if(previousHash!==null&&ledger.previousHash!==previousHash)
        throw new ReconciliationError('ledger_fork','Ledger hash chain changed at '+expect);
      previousHash=ledger.hash;expect++;
    }
    const last=page.ledgers[page.ledgers.length-1]!;
    const count=page.ledgers.reduce((n,f)=>n+f.payments.length,0);
    const commitNow=input.clock?input.clock():input.now;
    if(!Number.isSafeInteger(commitNow)||commitNow<input.now)
      throw new ReconciliationError('invalid_config','Invalid commit clock');
    checkpoints.commitPage('testnet',lease.token,lease.cursor,String(last.sequence),last.hash,commitNow,
      ()=>observations.applyObservedPage(page.ledgers,commitNow));
    return {status:'advanced',cursor:String(last.sequence),ledgers:page.ledgers.length,payments:count};
  }finally{checkpoints.release('testnet',lease.token,input.clock?input.clock():input.now);}
}

/** Read-only, bounded Horizon Testnet adapter. Every payment is independently
 * looked up with the existing finalized transaction verifier before persistence.
 * This uses a single Horizon provider, NOT independent provider quorum.
 */
export class HorizonLedgerPageSource implements LedgerPageSource {
  private readonly origin:string;
  private readonly transport:FetchLike;
  private readonly client:StellarLedgerClient;
  constructor(options:{transport?:FetchLike;origin?:string;client?:StellarLedgerClient;trustedSecondaryOrigin?:boolean}={}) {
    this.origin=options.origin??'https://horizon-testnet.stellar.org';
    if(this.origin!=='https://horizon-testnet.stellar.org'&&!/^https:\/\/127\.0\.0\.1:[0-9]+$/.test(this.origin)&&!(options.trustedSecondaryOrigin===true&&isTrustedPublicHorizonOrigin(this.origin)))
      throw new ReconciliationError('invalid_config','Only pinned Testnet Horizon or HTTPS loopback fixture allowed');
    this.transport=options.transport??fetch;
    this.client=options.client??new StellarLedgerClient('testnet',this.transport,2,7000,this.origin==='https://horizon-testnet.stellar.org'?undefined:this.origin,options.trustedSecondaryOrigin===true);
    if(this.client.network!=='testnet')throw new ReconciliationError('invalid_config','Cross-network ledger client');
  }
  private async get(path:string):Promise<Record<string,unknown>> {
    if(!/^\/[A-Za-z0-9_/?=&%-]*$/.test(path)||path.startsWith('//'))throw new ReconciliationError('invalid_config','Unsafe Horizon path');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7000);
    try {
      const response=await this.transport(this.origin+path,{method:'GET',redirect:'error',signal:controller.signal,headers:{accept:'application/json'}});
      if(response.status!==200||!response.headers.get('content-type')?.startsWith('application/json'))
        throw new ReconciliationError('provider_error','Horizon returned '+response.status);
      const raw=await response.text();
      if(raw.length>262144)throw new ReconciliationError('incomplete_page','Oversized Horizon page');
      const parsed:unknown=JSON.parse(raw);
      if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('Object expected');
      return parsed as Record<string,unknown>;
    }catch(error){
      if(error instanceof ReconciliationError)throw error;
      throw new ReconciliationError('provider_error','Horizon request failed or returned invalid JSON');
    }finally{clearTimeout(timer);}
  }
  private records(json:Record<string,unknown>):Record<string,unknown>[] {
    const embedded=json._embedded;
    if(!embedded||typeof embedded!=='object'||Array.isArray(embedded)||!Array.isArray((embedded as Record<string,unknown>).records))
      throw new ReconciliationError('incomplete_page','Missing Horizon records');
    const records=(embedded as {records:unknown[]}).records;
    if(records.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw new ReconciliationError('incomplete_page','Malformed Horizon record');
    return records as Record<string,unknown>[];
  }
  private async operations(sequence:number):Promise<Record<string,unknown>[]> {
    const all:Record<string,unknown>[]=[],seen=new Set<string>();
    let cursor:bigint|null=null;
    for(let page=0;page<10;page++){
      const records=this.records(await this.get('/ledgers/'+sequence+'/operations?limit=200'+(cursor===null?'':'&cursor='+cursor)));
      if(records.length>200)throw new ReconciliationError('incomplete_page','Oversized operation page');
      for(const op of records){
        const token=op.paging_token;
        if(typeof token!=='string'||!CURSOR.test(token))throw new ReconciliationError('invalid_operation','Invalid Horizon paging token');
        const number=BigInt(token);
        if(cursor!==null&&number<=cursor)throw new ReconciliationError('ledger_reordered','Operation paging token moved backwards');
        if(seen.has(token))throw new ReconciliationError('invalid_operation','Duplicate Horizon operation');
        seen.add(token);cursor=number;all.push(op);
      }
      if(records.length<200)return all;
    }
    throw new ReconciliationError('incomplete_page','Ledger has more than 2000 operations; refusing partial checkpoint');
  }
  async readAfter(sequence:number,limit:number):Promise<LedgerPage> {
    if(!Number.isSafeInteger(sequence)||sequence<0||!Number.isSafeInteger(limit)||limit<1||limit>10)
      throw new ReconciliationError('invalid_config','Invalid page cursor or limit');
    const root=await this.get('/');
    if(root.network_passphrase!==PASSPHRASE.testnet)throw new ReconciliationError('provider_error','Wrong Stellar network passphrase');
    const headRecords=this.records(await this.get('/ledgers?order=desc&limit=1'));
    if(headRecords.length!==1||!validSequence(headRecords[0]?.sequence))
      throw new ReconciliationError('provider_error','Cannot establish latest closed ledger');
    const head=(headRecords[0]!.sequence as number)-1;
    if(head<sequence)return {head,ledgers:[]};
    const end=Math.min(head,sequence+limit),ledgers:LedgerFrame[]=[];
    for(let n=sequence+1;n<=end;n++){
      const entry=await this.get('/ledgers/'+n);
      if(entry.sequence!==n||typeof entry.hash!=='string'||!HASH.test(entry.hash)||
        typeof entry.prev_hash!=='string'||!HASH.test(entry.prev_hash)||
        !Number.isSafeInteger(entry.operation_count)||Number(entry.operation_count)<0||Number(entry.operation_count)>2000)
        throw new ReconciliationError('ledger_gap','Incomplete or mismatched ledger '+n);
      const operations=await this.operations(n),payments:Payment[]=[];
      if(operations.length!==entry.operation_count)
        throw new ReconciliationError('incomplete_page','Ledger '+n+' operation count mismatch');
      const lookups=new Map<string,Awaited<ReturnType<StellarLedgerClient['lookup']>>>();
      for(const operation of operations){
        if(operation.type!=='payment')continue;
        const hash=operation.transaction_hash, token=operation.paging_token;
        if(typeof hash!=='string'||!HASH.test(hash)||typeof token!=='string'||operation.transaction_successful!==true)
          throw new ReconciliationError('invalid_operation','Malformed successful payment reference');
        let lookup=lookups.get(hash);
        if(!lookup){lookup=await this.client.lookup(hash);lookups.set(hash,lookup);}
        if(lookup.transaction.ledger!==n)throw new ReconciliationError('invalid_operation','Payment belongs to another ledger');
        const indexes=lookup.operations.flatMap((op,i)=>op.paging_token===token?[i]:[]);
        if(indexes.length!==1)throw new ReconciliationError('invalid_operation','Payment operation cannot be independently identified');
        payments.push(normalizePayment(lookup,indexes[0]!));
      }
      ledgers.push({sequence:n,hash:entry.hash,previousHash:entry.prev_hash,payments});
    }
    return {head,ledgers};
  }
}
