/** Issue #58: independently scoped opt-in preferences and mocked delivery.
 * No contact address is accepted. No external notifications are sent here.
 */
import {createHash,randomBytes} from 'node:crypto';
const HEX64=/^[0-9a-f]{64}$/;
const kinds=new Set(['recovery_request','recipient_consent','verified_refund']);
export class PreferenceError extends Error{
 constructor(code){super(code);this.name='PreferenceError';this.code=code;}
}
function required(v){if(!v||typeof v!=='string'||v.length>140)throw new PreferenceError('invalid_account');}
export function notificationTemplate({kind,reference}){
 if(!kinds.has(kind)||!HEX64.test(reference))throw new PreferenceError('invalid_event');
 return Object.freeze({kind,title:kind==='recovery_request'?'New recovery request':kind==='recipient_consent'?'Recipient decision recorded':'Verified refund update',
  message:'Open your authenticated Stellar Reclaim workspace to view the update.'});
}
export class OptInNotificationPreferences{
 constructor(db,{network='testnet',now=()=>Math.floor(Date.now()/1000)}={}){
  if(network!=='testnet')throw new PreferenceError('testnet_only');
  this.db=db;this.network=network;this.now=now;
  db.exec(`CREATE TABLE IF NOT EXISTS recovery_notification_prefs (
   network TEXT NOT NULL,account TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
   kinds TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(network,account));
   CREATE TABLE IF NOT EXISTS recovery_notification_events (
   event_id TEXT PRIMARY KEY,network TEXT NOT NULL,account TEXT NOT NULL,
   reference_hash TEXT NOT NULL,kind TEXT NOT NULL,created_at INTEGER NOT NULL,
   delivered_at INTEGER,UNIQUE(network,account,reference_hash,kind));`);
 }
 /** Session actor is supplied only by an already authenticated caller. */
 update({actor,account,enabled,kinds:subscribed}){
  required(account);
  if(actor!==account)throw new PreferenceError('unauthorized');
  if(typeof enabled!=='boolean'||!Array.isArray(subscribed)||subscribed.length>3||
   new Set(subscribed).size!==subscribed.length||subscribed.some(x=>!kinds.has(x)))
   throw new PreferenceError('invalid_preference');
  const when=this.now();
  this.db.exec('BEGIN IMMEDIATE');
  try{
   this.db.prepare('INSERT INTO recovery_notification_prefs VALUES(?,?,?,?,?) ON CONFLICT(network,account) DO UPDATE SET enabled=excluded.enabled,kinds=excluded.kinds,updated_at=excluded.updated_at')
    .run(this.network,account,enabled?1:0,JSON.stringify(subscribed),when);
   if(!enabled)this.db.prepare('DELETE FROM recovery_notification_events WHERE network=? AND account=? AND delivered_at IS NULL').run(this.network,account);
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
  return {enabled,kinds:subscribed};
 }
 status({actor,account}){
  required(account);
  if(actor!==account)throw new PreferenceError('unauthorized');
  const r=this.db.prepare('SELECT enabled,kinds FROM recovery_notification_prefs WHERE network=? AND account=?').get(this.network,account);
  return {enabled:r?.enabled===1,kinds:r?JSON.parse(r.kinds):[]};
 }
 enqueue({account,kind,reference}){
  required(account);notificationTemplate({kind,reference});
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const r=this.db.prepare('SELECT enabled,kinds FROM recovery_notification_prefs WHERE network=? AND account=?').get(this.network,account);
   if(r?.enabled!==1||!JSON.parse(r.kinds).includes(kind)){this.db.exec('COMMIT');return false;}
   const hash=createHash('sha256').update(reference).digest('hex');
   const result=this.db.prepare('INSERT OR IGNORE INTO recovery_notification_events VALUES(?,?,?,?,?,?,NULL)')
    .run(randomBytes(32).toString('hex'),this.network,account,hash,kind,this.now());
   this.db.exec('COMMIT');
   return result.changes===1;
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 /** A test/local adapter may deliver only redacted templates. */
 async deliverMock({actor,account,deliver}){
  required(account);
  if(actor!==account)throw new PreferenceError('unauthorized');
  if(typeof deliver!=='function')throw new PreferenceError('invalid_adapter');
  const events=this.db.prepare('SELECT event_id,kind FROM recovery_notification_events WHERE network=? AND account=? AND delivered_at IS NULL ORDER BY created_at,event_id LIMIT 20').all(this.network,account);
  let delivered=0;
  for(const event of events){
   const template=notificationTemplate({kind:event.kind,reference:'0'.repeat(64)});
   await deliver(template);
   const r=this.db.prepare('UPDATE recovery_notification_events SET delivered_at=? WHERE event_id=? AND delivered_at IS NULL AND EXISTS(SELECT 1 FROM recovery_notification_prefs WHERE network=? AND account=? AND enabled=1)')
    .run(this.now(),event.event_id,this.network,account);
   delivered+=r.changes;
  }
  return {delivered};
 }
}
