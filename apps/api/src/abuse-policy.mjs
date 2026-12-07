/** Recipient-authenticated report/block controls. Reporting is never an
 * allegation of fraud and never automatically sanctions the reported account.
 */
import {assertAccount} from '../../../packages/core/src/index.ts';
const DIGEST=/^[a-f0-9]{64}$/;
export class AbusePolicyError extends Error{constructor(code){super(code);this.code=code;this.name='AbusePolicyError';}}
export class AbusePolicy{
 constructor(db,{now=()=>Math.floor(Date.now()/1000)}={}){
  this.db=db;this.now=now;
  db.exec(`CREATE TABLE IF NOT EXISTS recipient_blocks (
   recipient TEXT NOT NULL, sender TEXT NOT NULL,network TEXT NOT NULL CHECK(network='testnet'),
   created_at INTEGER NOT NULL, PRIMARY KEY(recipient,sender,network));
   CREATE TABLE IF NOT EXISTS recipient_abuse_reports (
   recipient TEXT NOT NULL,request_digest TEXT NOT NULL,reason TEXT NOT NULL CHECK(reason IN ('unwanted','suspicious','other')),
   created_at INTEGER NOT NULL,PRIMARY KEY(recipient,request_digest),
   FOREIGN KEY(request_digest) REFERENCES recovery_requests(digest) ON DELETE RESTRICT);
   CREATE INDEX IF NOT EXISTS recipient_abuse_reports_time ON recipient_abuse_reports(created_at);`);
  this.request=db.prepare("SELECT recipient,original_sender FROM recovery_requests WHERE digest=? AND network='testnet'");
 }
 report({actor,digest,reason}){
  assertAccount(actor);
  if(typeof digest!=='string'||!DIGEST.test(digest)||!['unwanted','suspicious','other'].includes(reason))
   throw new AbusePolicyError('invalid_report');
  const row=this.request.get(digest);
  if(!row||row.recipient!==actor)throw new AbusePolicyError('not_found');
  const at=this.now();
  const result=this.db.prepare('INSERT OR IGNORE INTO recipient_abuse_reports(recipient,request_digest,reason,created_at) VALUES(?,?,?,?)')
   .run(actor,digest,reason,at);
  return {recorded:result.changes===1,reviewStatus:'unreviewed',enforcement:'none'};
 }
 setBlocked({actor,sender,blocked}){
  assertAccount(actor);assertAccount(sender);
  if(actor===sender||typeof blocked!=='boolean')throw new AbusePolicyError('invalid_block');
  if(blocked)this.db.prepare('INSERT OR IGNORE INTO recipient_blocks(recipient,sender,network,created_at) VALUES(?,?,?,?)')
   .run(actor,sender,'testnet',this.now());
  else this.db.prepare("DELETE FROM recipient_blocks WHERE recipient=? AND sender=? AND network='testnet'").run(actor,sender);
  return {blocked:this.isBlocked(actor,sender)};
 }
 isBlocked(recipient,sender){
  return !!this.db.prepare("SELECT 1 FROM recipient_blocks WHERE recipient=? AND sender=? AND network='testnet'").get(recipient,sender);
 }
 filterInbox(recipient,rows){
  return rows.filter(row=>!this.isBlocked(recipient,JSON.parse(row.canonical_json).originalSender));
 }
}
