/** Issue #57: recipient-signed, sender-acknowledged voluntary proposals.
 * No wallet is debited and no debt enforcement is provided.
 */
import {randomBytes} from 'node:crypto';
import {PASSPHRASE,assertAccount,decodeAccount} from '../../../packages/core/src/index.ts';
import {assertDomain} from '../../../packages/auth/src/challenge.ts';
import {verifySep53AccountSignature} from '../../../packages/auth/src/sep53.ts';

const HASH=/^[0-9a-f]{64}$/,MAX=9223372036854775807n;
export class ProposalError extends Error{constructor(code){super(code);this.name='ProposalError';this.code=code;}}
const fail=code=>{throw new ProposalError(code);};
function account(value){
 try{assertAccount(value);if(decodeAccount(value).muxed)fail('invalid_account');}
 catch{fail('invalid_account');}
 return value;
}
function amount(s){
 if(typeof s!=='string'||!/^[1-9][0-9]*$/.test(s)||BigInt(s)>MAX)fail('invalid_amount');
 return BigInt(s);
}
export function proposalSigningBytes(proposal){
 const p=proposal;
 if(!p||p.version!==1||p.network!=='testnet'||!HASH.test(p.digest)||!HASH.test(p.nonce)||
  typeof p.domain!=='string'||typeof p.purpose!=='string'||p.purpose!=='voluntary_repayment'||
  !Array.isArray(p.installments)||p.installments.length<1||p.installments.length>24||
  !Number.isSafeInteger(p.issuedAt)||!Number.isSafeInteger(p.expiresAt)||p.issuedAt<0||
  p.expiresAt<=p.issuedAt||p.expiresAt-p.issuedAt>86400||
  Object.keys(p).sort().join('|')!==['version','domain','network','digest','nonce','recipient','sender','purpose','issuedAt','expiresAt','installments'].sort().join('|'))
  fail('invalid_proposal');
 try{assertDomain(p.domain);}catch{fail('invalid_domain');}
 account(p.recipient);account(p.sender);
 let last=p.issuedAt,total=0n;
 for(const part of p.installments){
  if(!part||Object.keys(part).sort().join('|')!=='amountStroops|dueAt'||!Number.isSafeInteger(part.dueAt)||
    part.dueAt<=last||part.dueAt>p.issuedAt+365*86400)fail('invalid_schedule');
  last=part.dueAt;total+=amount(part.amountStroops);
  if(total>MAX)fail('invalid_amount');
 }
 return new TextEncoder().encode('stellar-reclaim.voluntary-repayment.v1\n'+PASSPHRASE.testnet+'\n'+
  JSON.stringify({version:1,domain:p.domain,network:p.network,digest:p.digest,nonce:p.nonce,
   recipient:p.recipient,sender:p.sender,purpose:p.purpose,issuedAt:p.issuedAt,
   expiresAt:p.expiresAt,installments:p.installments.map(x=>({dueAt:x.dueAt,amountStroops:x.amountStroops}))}));
}
export function acknowledgementSigningBytes({domain,network,digest,nonce,proposalId,sender,issuedAt,expiresAt}){
 if(network!=='testnet'||!HASH.test(digest)||!HASH.test(nonce)||!HASH.test(proposalId)||
  !Number.isSafeInteger(issuedAt)||!Number.isSafeInteger(expiresAt)||expiresAt<=issuedAt||
  expiresAt-issuedAt>300)fail('invalid_acknowledgement');
 try{assertDomain(domain);}catch{fail('invalid_acknowledgement');}account(sender);
 return new TextEncoder().encode('stellar-reclaim.voluntary-repayment-ack.v1\n'+PASSPHRASE.testnet+'\n'+
  JSON.stringify({domain,network,digest,nonce,proposalId,sender,issuedAt,expiresAt}));
}
export class RepaymentProposalService{
 constructor(db,{origin,now=()=>Math.floor(Date.now()/1000),verify=verifySep53AccountSignature}={}){
  if(!origin)fail('invalid_domain');this.db=db;this.origin=origin;this.now=now;this.verify=verify;
  try{assertDomain(origin);}catch{fail('invalid_domain');}
  db.exec(`CREATE TABLE IF NOT EXISTS voluntary_repayment_proposals (
   proposal_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL REFERENCES recovery_requests(digest),
   recipient TEXT NOT NULL,sender TEXT NOT NULL,proposal_json TEXT NOT NULL,proposal_signature TEXT NOT NULL,
   expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL,
   acknowledged_at INTEGER,ack_signature TEXT,ack_nonce TEXT,
   UNIQUE(request_digest,recipient,sender,proposal_id));
   CREATE TABLE IF NOT EXISTS voluntary_repayment_nonce_use (
   network TEXT NOT NULL,request_digest TEXT NOT NULL,nonce TEXT NOT NULL,PRIMARY KEY(network,request_digest,nonce));`);
  this.request=db.prepare('SELECT canonical_json FROM recovery_requests WHERE digest=?');
  this.get=db.prepare('SELECT * FROM voluntary_repayment_proposals WHERE proposal_id=?');
 }
 async propose({actor,proposal,signature}){
  const p=proposal,now=this.now();let bytes;
  try{bytes=proposalSigningBytes(p);}catch{fail('invalid_proposal');}
  if(p.domain!==this.origin||p.network!=='testnet'||p.recipient!==actor||
     now<p.issuedAt-30||now>=p.expiresAt)fail('unauthorized_or_expired');
  const r=this.request.get(p.digest);
  if(!r)fail('not_found');
  const data=JSON.parse(r.canonical_json);
  if(data.network!==p.network||data.recipient!==actor||data.originalSender!==p.sender)fail('not_found');
  if(!Number.isSafeInteger(data.expiresAt)||now>=data.expiresAt)fail('expired_request');
  if(p.installments.reduce((n,x)=>n+BigInt(x.amountStroops),0n)>amountFromDecimal(data.requestedAmount))fail('overpayment');
  let valid=false;try{valid=await this.verify(actor,signature,bytes);}catch{valid=false;}
  if(!valid)fail('invalid_signature');
  const id=randomBytes(32).toString('hex');
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const committedAt=this.now();
   if(committedAt>=p.expiresAt||committedAt>=data.expiresAt||committedAt<p.issuedAt-30)fail('expired');
   const nonce=this.db.prepare('INSERT OR IGNORE INTO voluntary_repayment_nonce_use VALUES(?,?,?)').run(p.network,p.digest,p.nonce);
   if(nonce.changes!==1)fail('replayed');
   this.db.prepare('INSERT INTO voluntary_repayment_proposals(proposal_id,request_digest,recipient,sender,proposal_json,proposal_signature,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(id,p.digest,actor,p.sender,JSON.stringify(p),signature,p.expiresAt,committedAt);
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
  return {proposalId:id,status:'awaiting_sender_acknowledgement',expiresAt:p.expiresAt,automatedDebit:false,enforceableDebt:false};
 }
 async acknowledge({actor,ack,signature}){
  if(!ack||actor!==ack.sender||ack.domain!==this.origin||ack.network!=='testnet')fail('unauthorized');
  const now=this.now(),row=this.get.get(ack.proposalId);
  if(!row||row.sender!==actor||row.request_digest!==ack.digest)fail('not_found');
  if(now>=row.expires_at||now>=ack.expiresAt||now<ack.issuedAt-30)fail('expired');
  const request=this.request.get(row.request_digest);
  if(!request||!Number.isSafeInteger(JSON.parse(request.canonical_json).expiresAt)||now>=JSON.parse(request.canonical_json).expiresAt)fail('expired_request');
  if(ack.expiresAt-ack.issuedAt>300)fail('invalid_acknowledgement');
  let bytes;try{bytes=acknowledgementSigningBytes(ack);}catch{fail('invalid_acknowledgement');}
  let valid=false;try{valid=await this.verify(actor,signature,bytes);}catch{valid=false;}
  if(!valid)fail('invalid_signature');
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const committedAt=this.now();
   if(committedAt>=row.expires_at||committedAt>=ack.expiresAt||committedAt>=JSON.parse(request.canonical_json).expiresAt)fail('expired');
   const updated=this.db.prepare('UPDATE voluntary_repayment_proposals SET acknowledged_at=?,ack_signature=?,ack_nonce=? WHERE proposal_id=? AND acknowledged_at IS NULL AND expires_at>?')
    .run(committedAt,signature,ack.nonce,ack.proposalId,committedAt);
   if(updated.changes!==1)fail('already_acknowledged_or_expired');
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
  return {proposalId:ack.proposalId,status:'acknowledged',automatedDebit:false,enforceableDebt:false};
 }
 status({actor,proposalId}){
  if(!HASH.test(proposalId))fail('not_found');
  const row=this.get.get(proposalId);
  if(!row||![row.recipient,row.sender].includes(actor))fail('not_found');
  return {proposalId,status:this.now()>=row.expires_at?'expired':row.acknowledged_at!==null?'acknowledged':'awaiting_sender_acknowledgement',
   installments:JSON.parse(row.proposal_json).installments,automatedDebit:false,enforceableDebt:false};
 }
}
function amountFromDecimal(value){
 if(typeof value!=='string'||!/^(0|[1-9][0-9]*)(?:\.[0-9]{1,7})?$/.test(value))fail('invalid_amount');
 const [whole,fraction='']=value.split('.');
 return BigInt(whole)*10000000n+BigInt(fraction.padEnd(7,'0')||'0');
}
