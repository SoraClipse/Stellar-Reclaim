/** Issue #77: opt-in, signed and replay-resistant Testnet webhook delivery.
 * No IP-based DNS rebinding exceptions, redirects, credentials or implicit sends.
 * The caller must authenticate owners before changing subscriptions.
 */
import {createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';
import {lookup as dnsLookup} from 'node:dns/promises';
import {request as httpsRequest} from 'node:https';
const HEX=/^[0-9a-f]{64}$/;
const HOST=/^[a-z0-9.-]{1,253}$/;
const EVENT=/^[a-z][a-z0-9_.-]{0,63}$/;
const IP4PRIVATE=/^(?:10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|19[89]\.18\.|22[4-9]\.|23\d\.|24\d\.|25[0-5]\.)/;
const fail=code=>{throw new WebhookError(code);};
const sha=s=>createHash('sha256').update(s).digest('hex');
export class WebhookError extends Error{constructor(code){super(code);this.code=code;this.name='WebhookError';}}
export function validateWebhookUrl(value){
 if(typeof value!=='string'||value.length>300||!/^https:\/\/[^/?#]+/.test(value)||
  /^https:\/\/[^/?#]*:/.test(value))fail('invalid_url');
 let url;try{url=new URL(value);}catch{fail('invalid_url');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||url.pathname!=='/'||
  !HOST.test(url.hostname)||url.hostname==='localhost'||url.hostname.endsWith('.localhost')||
  url.hostname.endsWith('.local')||url.hostname.endsWith('.internal')||url.hostname.endsWith('.test')||
  url.hostname.endsWith('.invalid')||url.hostname.endsWith('.example')||isIP(url.hostname)||
  url.hostname.split('.').some(s=>!s||s.startsWith('-')||s.endsWith('-'))||
  !url.hostname.includes('.'))fail('invalid_url');
 return url.origin;
}
function publicIP(address){
 if(isIP(address)===4)return !IP4PRIVATE.test(address)&&!address.startsWith('192.0.0.')&&!address.startsWith('192.0.2.')&&!address.startsWith('198.51.100.')&&!address.startsWith('203.0.113.');
 if(isIP(address)!==6)return false;
 const a=address.toLowerCase();
 return !a.startsWith('::ffff:')&&!a.startsWith('fc')&&!a.startsWith('fd')&&!a.startsWith('fe8')&&!a.startsWith('fe9')&&!a.startsWith('fea')&&!a.startsWith('feb')&&!a.startsWith('ff')&&!['::','::1'].includes(a)&&!a.startsWith('2001:db8:');
}
export async function resolvePublicEndpoints(origin,{lookup=dnsLookup}={}){
 const host=new URL(validateWebhookUrl(origin)).hostname;
 let answers;try{answers=await lookup(host,{all:true,verbatim:true});}catch{fail('dns_unavailable');}
 if(!Array.isArray(answers)||!answers.length||answers.length>16||answers.some(x=>!x||!publicIP(x.address)))fail('ssrf_blocked');
 return answers.map(x=>x.address);
}
export function webhookSignature(secret,id,timestamp,body){
 if(typeof secret!=='string'||!HEX.test(secret)||typeof id!=='string'||!HEX.test(id)||
   !Number.isSafeInteger(timestamp)||timestamp<0||typeof body!=='string')fail('invalid_signature_input');
 return createHmac('sha256',Buffer.from(secret,'hex')).update('v1.'+id+'.'+timestamp+'.'+body).digest('hex');
}
export function verifyWebhookSignature(secret,{id,timestamp,body,signature,now=Math.floor(Date.now()/1000)}){
 if(!Number.isSafeInteger(now)||Math.abs(now-timestamp)>300||typeof signature!=='string'||!HEX.test(signature))return false;
 let computed;try{computed=webhookSignature(secret,id,timestamp,body);}catch{return false;}
 return timingSafeEqual(Buffer.from(computed,'hex'),Buffer.from(signature,'hex'));
}

/** HTTPS transport pinned to a previously validated DNS answer. The TLS
 * certificate is verified for the original hostname; redirects are refused.
 */
export function sendPinnedHttps(origin,{headers,body,resolvedAddresses,signal}){
 if(!Array.isArray(resolvedAddresses)||!resolvedAddresses.length||
  resolvedAddresses.some(ip=>!publicIP(ip)))return Promise.reject(new WebhookError('ssrf_blocked'));
 const url=new URL(validateWebhookUrl(origin)),address=resolvedAddresses[0];
 return new Promise((resolve,reject)=>{
  const req=httpsRequest({protocol:'https:',hostname:url.hostname,port:443,path:'/',method:'POST',
   headers:{...headers,'content-length':Buffer.byteLength(body)},
   lookup:(host,opts,callback)=>callback(null,address,isIP(address)),servername:url.hostname,
   timeout:5000,rejectUnauthorized:true,agent:false},res=>{
   // Never follow redirect responses or read arbitrary bodies.
   res.resume();resolve({status:res.statusCode});
  });
  req.on('error',reject);req.on('timeout',()=>req.destroy(new Error('webhook_timeout')));
  if(signal){if(signal.aborted){req.destroy(new Error('webhook_aborted'));return;}
   signal.addEventListener('abort',()=>req.destroy(new Error('webhook_aborted')),{once:true});}
  req.end(body);
 });
}

/** Durable receiver-side replay guard, independent of the delivery sender. */
export class WebhookReplayGuard{
 constructor(db,{now=()=>Math.floor(Date.now()/1000)}={}){
  this.db=db;this.now=now;
  db.exec("CREATE TABLE IF NOT EXISTS webhook_seen_ids(id TEXT PRIMARY KEY CHECK(length(id)=64),expires_at INTEGER NOT NULL);");
 }
 verifyAndConsume(secret,envelope){
  if(!verifyWebhookSignature(secret,{...envelope,now:this.now()}))return false;
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const tick=this.now();
   this.db.prepare('DELETE FROM webhook_seen_ids WHERE expires_at<=?').run(tick);
   const inserted=this.db.prepare('INSERT OR IGNORE INTO webhook_seen_ids VALUES(?,?)').run(envelope.id,tick+300).changes;
   this.db.exec('COMMIT');return inserted===1;
  }catch{try{this.db.exec('ROLLBACK');}catch{}return false;}
 }
}
export class RecoveryWebhooks{
 constructor(db,{now=()=>Math.floor(Date.now()/1000),lookup=dnsLookup,transport=sendPinnedHttps}={}){
  this.db=db;this.now=now;this.lookup=lookup;this.transport=transport;
  db.exec(`CREATE TABLE IF NOT EXISTS recovery_webhook_subscriptions (
   id TEXT PRIMARY KEY CHECK(length(id)=64), owner TEXT NOT NULL, origin TEXT NOT NULL,
   secret TEXT NOT NULL CHECK(length(secret)=64), enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),
   UNIQUE(owner,origin));
   CREATE TABLE IF NOT EXISTS recovery_webhook_events (
    id TEXT PRIMARY KEY CHECK(length(id)=64), subscription_id TEXT NOT NULL REFERENCES recovery_webhook_subscriptions(id),
    event_key_hash TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN('queued','leased','delivered','dead')),
    attempts INTEGER NOT NULL DEFAULT 0,run_at INTEGER NOT NULL,lease_until INTEGER,
    created_at INTEGER NOT NULL,UNIQUE(subscription_id,event_key_hash));
   CREATE INDEX IF NOT EXISTS webhook_ready ON recovery_webhook_events(status,run_at);`);
 }
 tx(fn){this.db.exec('BEGIN IMMEDIATE');try{const v=fn();this.db.exec('COMMIT');return v;}
  catch(e){this.db.exec('ROLLBACK');throw e;}}
 subscribe({owner,origin}){
  if(typeof owner!=='string'||owner.length<1||owner.length>128)fail('invalid_owner');
  const url=validateWebhookUrl(origin),secret=randomBytes(32).toString('hex'),id=randomBytes(32).toString('hex');
  return this.tx(()=>{
   const prior=this.db.prepare('SELECT id FROM recovery_webhook_subscriptions WHERE owner=? AND origin=?').get(owner,url);
   if(prior)fail('already_subscribed');
   this.db.prepare('INSERT INTO recovery_webhook_subscriptions VALUES(?,?,?,?,1)').run(id,owner,url,secret);
   return {subscriptionId:id,signingSecret:secret}; // Show only once to authenticated owner.
  });
 }
 unsubscribe({owner,subscriptionId}){
  if(!HEX.test(subscriptionId)||typeof owner!=='string')fail('invalid_owner');
  return this.tx(()=>{
   const changed=this.db.prepare('UPDATE recovery_webhook_subscriptions SET enabled=0,secret=? WHERE id=? AND owner=? AND enabled=1').run(randomBytes(32).toString('hex'),subscriptionId,owner).changes;
   if(changed===1)this.db.prepare("UPDATE recovery_webhook_events SET status='dead' WHERE subscription_id=? AND status IN ('queued','leased')").run(subscriptionId);
   return changed===1;
  });
 }
 enqueue({subscriptionId,key,kind,payload}){
  if(typeof subscriptionId!=='string'||!HEX.test(subscriptionId)||typeof key!=='string'||key.length<1||key.length>128||
    !EVENT.test(kind)||!payload||typeof payload!=='object'||Array.isArray(payload)||
   Object.keys(payload).some(k=>!['requestDigest','status','network'].includes(k))||
   !HEX.test(payload.requestDigest)||!['requested','accepted','declined','partially_refunded','refunded','expired'].includes(payload.status)||payload.network!=='testnet')fail('invalid_event');
  let body;try{body=JSON.stringify({version:1,kind,payload});}catch{fail('invalid_event');}
  if(Buffer.byteLength(body)>4096)fail('payload_too_large');
  return this.tx(()=>{
   const sub=this.db.prepare('SELECT enabled FROM recovery_webhook_subscriptions WHERE id=?').get(subscriptionId);
   if(sub?.enabled!==1)fail('not_subscribed');
   const h=sha(kind+'\0'+key),existing=this.db.prepare('SELECT id FROM recovery_webhook_events WHERE subscription_id=? AND event_key_hash=?').get(subscriptionId,h);
   if(existing)return {eventId:existing.id,created:false};
   const id=randomBytes(32).toString('hex'),at=this.now();
   this.db.prepare("INSERT INTO recovery_webhook_events(id,subscription_id,event_key_hash,kind,body,status,run_at,created_at) VALUES(?,?,?,?,?,'queued',?,?)").run(id,subscriptionId,h,kind,body,at,at);
   return {eventId:id,created:true};
  });
 }
 async deliverNext(){
  const row=this.tx(()=>{
   const tick=this.now();
   // A crashed worker may relinquish a lease only after timeout; retries are bounded.
   this.db.prepare("UPDATE recovery_webhook_events SET status='dead',lease_until=NULL WHERE status='leased' AND lease_until<=? AND attempts>=3").run(tick);
   this.db.prepare("UPDATE recovery_webhook_events SET status='queued',lease_until=NULL WHERE status='leased' AND lease_until<=? AND attempts<3").run(tick);
   const found=this.db.prepare("SELECT e.*,s.origin,s.secret,s.enabled FROM recovery_webhook_events e JOIN recovery_webhook_subscriptions s ON e.subscription_id=s.id WHERE e.status='queued' AND e.run_at<=? AND s.enabled=1 ORDER BY e.run_at,e.created_at,e.id LIMIT 1").get(tick);
   if(!found)return null;
   const updated=this.db.prepare("UPDATE recovery_webhook_events SET status='leased',attempts=attempts+1,lease_until=? WHERE id=? AND status='queued'").run(tick+30,found.id);
   return updated.changes===1?found:null;
  });
  if(!row)return null;
  let ok=false,reason='delivery_failed';
  try{
   const endpoints=await resolvePublicEndpoints(row.origin,{lookup:this.lookup});
   const at=this.now(),signature=webhookSignature(row.secret,row.id,at,row.body);
   const reply=await this.transport(row.origin,{method:'POST',redirect:'error',credentials:'omit',
    headers:{'content-type':'application/json','x-reclaim-webhook-id':row.id,'x-reclaim-webhook-timestamp':String(at),'x-reclaim-webhook-signature':'v1='+signature},
    body:row.body,signal:AbortSignal.timeout(5000),resolvedAddresses:endpoints});
   ok=reply?.status>=200&&reply.status<300;
  }catch(e){reason=e instanceof WebhookError?e.code:'delivery_failed';}
  const status=this.tx(()=>{
   const current=this.db.prepare('SELECT attempts,status FROM recovery_webhook_events WHERE id=?').get(row.id);
   if(current?.status!=='leased')return current?.status??'dead';
   const next=ok?'delivered':current.attempts>=3?'dead':'queued';
   this.db.prepare('UPDATE recovery_webhook_events SET status=?,run_at=?,lease_until=NULL WHERE id=? AND status=\'leased\'')
    .run(next,this.now()+Math.min(3600,30*2**(current.attempts-1)),row.id);
   return next;
  });
  return {eventId:row.id,status,reason:ok?'delivered':reason};
 }
}
