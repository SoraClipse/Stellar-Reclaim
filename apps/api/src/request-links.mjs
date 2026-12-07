/** Issue #59: opaque, revocable scoped links. No record details leave the
 * service without an independently authenticated account identity.
 */
import {createHash,randomBytes} from 'node:crypto';
const HEX64=/^[0-9a-f]{64}$/;
export class ShareLinkError extends Error{constructor(code){super(code);this.name='ShareLinkError';this.code=code;}}
const hash=v=>createHash('sha256').update(v).digest('hex');
export class ScopedRequestLinks{
 constructor(db,{now=()=>Math.floor(Date.now()/1000),origin='https://reclaim.example.org'}={}){
  const u=new URL(origin);
  if(u.protocol!=='https:'||u.pathname!=='/'||u.search||u.hash||u.username||u.password)throw new ShareLinkError('invalid_origin');
  this.db=db;this.origin=u.origin;this.now=now;
  db.exec(`CREATE TABLE IF NOT EXISTS shareable_request_links (
   token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
   request_digest TEXT NOT NULL REFERENCES recovery_requests(digest),
   owner TEXT NOT NULL,viewer TEXT NOT NULL,created_at INTEGER NOT NULL,
   expires_at INTEGER NOT NULL,revoked_at INTEGER,
   CHECK(expires_at>created_at));
   CREATE INDEX IF NOT EXISTS share_links_expiry ON shareable_request_links(expires_at);`);
  this.request=db.prepare('SELECT original_sender,recipient,network,expires_at FROM recovery_requests WHERE digest=?');
  this.lookup=db.prepare('SELECT request_digest,viewer,owner,expires_at,revoked_at FROM shareable_request_links WHERE token_hash=?');
 }
 create({actor,digest,viewer,expiresAt}){
  const when=this.now();
  if(!HEX64.test(digest)||typeof viewer!=='string'||viewer.length<1||viewer.length>140||
     !Number.isSafeInteger(expiresAt)||expiresAt<=when||expiresAt-when>86400)
    throw new ShareLinkError('invalid_link');
  const request=this.request.get(digest);
  if(!request||request.network!=='testnet'||request.original_sender!==actor||
    ![request.recipient,request.original_sender].includes(viewer))
    throw new ShareLinkError('not_found');
  if(request.expires_at<=when||expiresAt>request.expires_at)throw new ShareLinkError('invalid_link_expiry');
  const token=randomBytes(32).toString('hex');
  this.db.prepare('INSERT INTO shareable_request_links(token_hash,request_digest,owner,viewer,created_at,expires_at) VALUES(?,?,?,?,?,?)')
    .run(hash(token),digest,actor,viewer,when,expiresAt);
  return {token,url:this.origin+'/share/'+token,expiresAt};
 }
 /** Authenticate before invoking. Error shape is identical for every
  * unauthorized, unknown, revoked, expired, and malformed link.
  */
 resolve({actor,token}){
  if(typeof actor!=='string'||actor.length===0||typeof token!=='string'||!HEX64.test(token))
   throw new ShareLinkError('not_found');
  const row=this.lookup.get(hash(token));
  if(!row||row.revoked_at!==null||row.expires_at<=this.now()||row.viewer!==actor)
   throw new ShareLinkError('not_found');
  const request=this.request.get(row.request_digest);
  if(!request||request.network!=='testnet'||request.expires_at<=this.now()||![request.original_sender,request.recipient].includes(actor))
   throw new ShareLinkError('not_found');
  // Disclosure of a digest is only to an authenticated, scope-bound wallet.
  return {digest:row.request_digest,scope:'request_metadata_only'};
 }
 revoke({actor,token}){
  if(typeof token!=='string'||!HEX64.test(token))throw new ShareLinkError('not_found');
  const row=this.lookup.get(hash(token));
  if(!row||row.owner!==actor)throw new ShareLinkError('not_found');
  const result=this.db.prepare('UPDATE shareable_request_links SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL')
   .run(this.now(),hash(token));
  return {revoked:result.changes===1};
 }
}
