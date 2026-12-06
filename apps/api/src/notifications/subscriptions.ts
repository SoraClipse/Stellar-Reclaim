import {createHash,randomBytes} from 'node:crypto';
import {assertAccount,decodeAccount,PASSPHRASE,type Network} from '../../../../packages/core/src/index.ts';
import {assertDomain} from '../../../../packages/auth/src/challenge.ts';
import {verifySep53AccountSignature} from '../../../../packages/auth/src/sep53.ts';

type SqlStatement={
 run(...args:(string|number|null)[]):{changes:number};
 get(...args:(string|number|null)[]):any;
 all(...args:(string|number|null)[]):any[];
};
type SqlDatabase={exec(sql:string):void;prepare(sql:string):SqlStatement};
export type SubscriptionAction='subscribe'|'unsubscribe';
export type SubscriptionProof=Readonly<{version:1;domain:string;network:Network;account:string;action:SubscriptionAction;nonce:string;issuedAt:number;expiresAt:number}>;
export class NotificationError extends Error{
 readonly code:'invalid_proof'|'replayed'|'not_subscribed'|'invalid_receipt';
 constructor(code:NotificationError['code']){super(code);this.name='NotificationError';this.code=code;}
}
const HEX64=/^[0-9a-f]{64}$/;
const sha256=(value:string)=>createHash('sha256').update(value).digest('hex');
const WINDOW_SECONDS=180;
const MAX_ATTEMPTS=3;
const RETRIES=[60,240,0];
function transaction<T>(db:SqlDatabase,fn:()=>T):T{
 db.exec('BEGIN IMMEDIATE');
 try{const value=fn();db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}
}
/** Signed with SEP-53 by the subscribed wallet; does not include a contact address. */
export function subscriptionSigningBytes(proof:SubscriptionProof):Uint8Array{
 if(!proof||proof.version!==1||!['subscribe','unsubscribe'].includes(proof.action)||
    (proof.network!=='testnet'&&proof.network!=='public')||
    typeof proof.nonce!=='string'||!HEX64.test(proof.nonce)||
    !Number.isSafeInteger(proof.issuedAt)||!Number.isSafeInteger(proof.expiresAt)||
    proof.issuedAt<0||proof.expiresAt<=proof.issuedAt||proof.expiresAt-proof.issuedAt>WINDOW_SECONDS)throw new NotificationError('invalid_proof');
 assertDomain(proof.domain);
 assertAccount(proof.account);
 if(decodeAccount(proof.account).muxed)throw new NotificationError('invalid_proof');
 if(Object.keys(proof).sort().join('|')!==['version','domain','network','account','action','nonce','issuedAt','expiresAt'].sort().join('|'))
  throw new NotificationError('invalid_proof');
 const canonical={version:1,domain:proof.domain,network:proof.network,account:proof.account,action:proof.action,
  nonce:proof.nonce,issuedAt:proof.issuedAt,expiresAt:proof.expiresAt};
 return new TextEncoder().encode('stellar-reclaim.notification-subscription.v1\n'+PASSPHRASE[proof.network]+'\n'+JSON.stringify(canonical));
}
export class NotificationSubscriptions{
 private readonly db:SqlDatabase;
 private readonly domain:string;
 private readonly network:Network;
 constructor(db:SqlDatabase,domain:string,network:Network){
  this.db=db;this.domain=domain;this.network=network;
  assertDomain(domain);
  if(network!=='testnet'&&network!=='public')throw new TypeError('Invalid notification network');
  this.db.exec("CREATE TABLE IF NOT EXISTS notification_subscriptions ("+
   "network TEXT NOT NULL, account TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),"+
   "updated_at INTEGER NOT NULL, PRIMARY KEY(network,account));"+
   "CREATE TABLE IF NOT EXISTS notification_proof_nonces ("+
   "network TEXT NOT NULL, account TEXT NOT NULL, nonce TEXT NOT NULL CHECK(length(nonce)=64),"+
   "PRIMARY KEY(network,account,nonce));"+
   "CREATE TABLE IF NOT EXISTS notification_deliveries ("+
   "event_id TEXT PRIMARY KEY CHECK(length(event_id)=64),network TEXT NOT NULL,account TEXT NOT NULL,"+
   "event_digest TEXT NOT NULL CHECK(length(event_digest)=64),kind TEXT NOT NULL CHECK(kind='recovery_request'),"+
   "created_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),"+
   "next_at INTEGER NOT NULL,token_hash TEXT,acknowledged INTEGER NOT NULL DEFAULT 0 CHECK(acknowledged IN (0,1)),"+
   "UNIQUE(network,account,event_digest));"+
   "CREATE INDEX IF NOT EXISTS notification_deliveries_pending ON notification_deliveries(network,account,acknowledged,next_at);");
 }
 /** Account identity comes ONLY from the verified bearer session, never from the supplied proof. */
 async change(input:{account:string;proof:SubscriptionProof;signature:string;now:number}):Promise<{subscribed:boolean}>{
  const {proof,account,now}=input;
  if(!Number.isSafeInteger(now)||now<0||!proof||proof.domain!==this.domain||proof.network!==this.network||
    proof.account!==account||now<proof.issuedAt-30||now>=proof.expiresAt)throw new NotificationError('invalid_proof');
  let bytes:Uint8Array;
  try{bytes=subscriptionSigningBytes(proof);}catch{throw new NotificationError('invalid_proof');}
  let signed=false;
  try{signed=await verifySep53AccountSignature(account,input.signature,bytes);}catch{signed=false;}
  if(!signed)throw new NotificationError('invalid_proof');
  return transaction(this.db,()=>{
   const consumed=this.db.prepare('INSERT OR IGNORE INTO notification_proof_nonces(network,account,nonce) VALUES(?,?,?)')
    .run(this.network,account,proof.nonce).changes;
   if(consumed!==1)throw new NotificationError('replayed');
   const enabled=proof.action==='subscribe'?1:0;
   this.db.prepare('INSERT INTO notification_subscriptions(network,account,enabled,updated_at) VALUES(?,?,?,?) '+
    'ON CONFLICT(network,account) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at')
    .run(this.network,account,enabled,now);
   // Unsubscribe revokes every pending delivery, including outstanding receipt tokens.
   if(!enabled)this.db.prepare('DELETE FROM notification_deliveries WHERE network=? AND account=?')
    .run(this.network,account);
   return {subscribed:enabled===1};
  });
 }
 status(account:string):{subscribed:boolean}{
  assertAccount(account);
  const row=this.db.prepare('SELECT enabled FROM notification_subscriptions WHERE network=? AND account=?')
   .get(this.network,account);
  return {subscribed:row?.enabled===1};
 }
 /** Called only after the normal signed, ledger-validated request was persisted. */
 enqueue(input:{recipient:string;digest:string;now:number}):boolean{
  if(!HEX64.test(input.digest)||!Number.isSafeInteger(input.now)||input.now<0)throw new TypeError('Invalid notification event');
  assertAccount(input.recipient);
  return transaction(this.db,()=>{
   const active=this.db.prepare('SELECT enabled FROM notification_subscriptions WHERE network=? AND account=?')
    .get(this.network,input.recipient);
   if(active?.enabled!==1)return false;
   const created=this.db.prepare('INSERT OR IGNORE INTO notification_deliveries(event_id,network,account,event_digest,kind,created_at,next_at) VALUES(?,?,?,?,?,?,?)')
    .run(randomBytes(32).toString('hex'),this.network,input.recipient,input.digest,'recovery_request',input.now,input.now);
   return created.changes===1;
  });
 }
 /** Pull-only delivery. No email, SMS, wallet or transaction address is ever returned. */
 poll(account:string,now:number):{notifications:{id:string;kind:'recovery_request';createdAt:number;receiptToken:string}[]}{
  assertAccount(account);
  if(!Number.isSafeInteger(now)||now<0)throw new TypeError('Invalid delivery time');
  return transaction(this.db,()=>{
   if(!this.status(account).subscribed)return {notifications:[]};
   const rows=this.db.prepare('SELECT event_id,kind,created_at,attempts FROM notification_deliveries '+
    'WHERE network=? AND account=? AND acknowledged=0 AND attempts<3 AND next_at<=? ORDER BY created_at,event_id LIMIT 10')
    .all(this.network,account,now);
   const notifications:{id:string;kind:'recovery_request';createdAt:number;receiptToken:string}[]=[];
   for(const row of rows){
    const receiptToken=randomBytes(32).toString('hex');
    const attempts=row.attempts+1;
    this.db.prepare('UPDATE notification_deliveries SET attempts=?,next_at=?,token_hash=? WHERE event_id=? AND network=? AND account=? AND acknowledged=0')
     .run(attempts,now+RETRIES[attempts-1]!,sha256(receiptToken),row.event_id,this.network,account);
    notifications.push({id:row.event_id,kind:'recovery_request',createdAt:row.created_at,receiptToken});
   }
   return {notifications};
  });
 }
 acknowledge(input:{account:string;id:string;receiptToken:string}):{acknowledged:true}{
  if(typeof input.id!=='string'||!HEX64.test(input.id)||typeof input.receiptToken!=='string'||!HEX64.test(input.receiptToken))
   throw new NotificationError('invalid_receipt');
  assertAccount(input.account);
  return transaction(this.db,()=>{
   if(!this.status(input.account).subscribed)throw new NotificationError('not_subscribed');
   const updated=this.db.prepare('UPDATE notification_deliveries SET acknowledged=1,token_hash=NULL '+
    'WHERE network=? AND account=? AND event_id=? AND acknowledged=0 AND token_hash=?')
    .run(this.network,input.account,input.id,sha256(input.receiptToken));
   if(updated.changes!==1)throw new NotificationError('invalid_receipt');
   return {acknowledged:true};
  });
 }
}
