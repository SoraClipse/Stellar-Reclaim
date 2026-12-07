/** Delete only account-owned private presentation artifacts, without
 * altering signed request identity, recipient decisions or refund evidence.
 */
import {assertAccount} from '../../../packages/core/src/index.ts';
export class PrivacyError extends Error{constructor(code){super(code);this.code=code;this.name='PrivacyError';}}
export class PrivacyControls{
 constructor(db,{now=()=>Math.floor(Date.now()/1000),reportRetentionSeconds=30*86400}={}){
  if(!Number.isSafeInteger(reportRetentionSeconds)||reportRetentionSeconds<3600||reportRetentionSeconds>90*86400)
   throw new PrivacyError('invalid_retention');
  this.db=db;this.now=now;this.reportRetentionSeconds=reportRetentionSeconds;
  db.exec(`CREATE TABLE IF NOT EXISTS recovery_privacy_preferences(
   network TEXT NOT NULL CHECK(network='testnet'),account TEXT NOT NULL,
   hide_history INTEGER NOT NULL CHECK(hide_history IN (0,1)),updated_at INTEGER NOT NULL,
   PRIMARY KEY(network,account));
   CREATE TABLE IF NOT EXISTS recovery_private_notes(
   network TEXT NOT NULL CHECK(network='testnet'),account TEXT NOT NULL,digest TEXT NOT NULL,
   note TEXT NOT NULL,created_at INTEGER NOT NULL,
   PRIMARY KEY(network,account,digest),
   FOREIGN KEY(digest) REFERENCES recovery_requests(digest) ON DELETE CASCADE);`);
 }
 view({actor}){
  assertAccount(actor);
  const row=this.db.prepare("SELECT hide_history FROM recovery_privacy_preferences WHERE network='testnet' AND account=?").get(actor);
  return {hideHistory:row?.hide_history===1};
 }
 erasePresentationData({actor}){
  assertAccount(actor);
  this.db.exec('BEGIN IMMEDIATE');
  try{
   // Private notes, subscription, delivery metadata, and session-independent
   // UI preferences can be removed. The canonical signed request cannot.
   const notes=this.db.prepare("DELETE FROM recovery_private_notes WHERE network='testnet' AND account=?").run(actor).changes;
   const deliveries=this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='notification_deliveries'").get()
    ?this.db.prepare("DELETE FROM notification_deliveries WHERE network='testnet' AND account=?").run(actor).changes:0;
   const blocks=this.db.prepare("DELETE FROM recipient_blocks WHERE recipient=?").run(actor).changes;
   const reports=this.db.prepare("DELETE FROM recipient_abuse_reports WHERE recipient=?").run(actor).changes;
   this.db.prepare("DELETE FROM recovery_privacy_preferences WHERE network='testnet' AND account=?").run(actor);
   this.db.exec('COMMIT');
   return {presentationDataErased:true,notes,deliveries,blocks,reports,settlementRecordsRetained:true,
    notice:'Signed requests, recipient decisions and verified payments remain for settlement integrity.'};
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 hideHistory({actor,hidden}){
  assertAccount(actor);
  if(typeof hidden!=='boolean')throw new PrivacyError('invalid_preference');
  this.db.prepare("INSERT INTO recovery_privacy_preferences(network,account,hide_history,updated_at) VALUES('testnet',?,?,?) ON CONFLICT(network,account) DO UPDATE SET hide_history=excluded.hide_history,updated_at=excluded.updated_at")
   .run(actor,hidden?1:0,this.now());
  return {hideHistory:hidden};
 }
 pruneReports(){
  return this.db.prepare('DELETE FROM recipient_abuse_reports WHERE created_at<?')
   .run(this.now()-this.reportRetentionSeconds).changes;
 }
}
