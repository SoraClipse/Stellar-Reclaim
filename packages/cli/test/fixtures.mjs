import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {requestSigningBytes,recoveryRequestDigest} from '../../protocol/src/request.ts';
import {receiptSigningBytes} from '../src/index.ts';

const ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function crc16(data){let crc=0;for(const byte of data){crc^=byte<<8;for(let i=0;i<8;i++)crc=crc&32768?((crc<<1)^0x1021)&65535:(crc<<1)&65535;}return crc;}
function encode(data){const crc=crc16(data);const bytes=[...data,crc&255,crc>>8];let bits=0,buffer=0,result='';for(const b of bytes){buffer=(buffer<<8)|b;bits+=8;while(bits>=5){bits-=5;result+=ALPHABET[(buffer>>>bits)&31];}}if(bits>0)result+=ALPHABET[(buffer<<(5-bits))&31];return result;}
function signer(start){
 // Public test-only fixed keys. NEVER use the generated accounts to hold funds.
 const seed=Buffer.from(Array.from({length:32},(_,i)=>start+i));
 const key=createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),seed]),format:'der',type:'pkcs8'});
 const pub=createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32);
 return {key,account:encode([48,...pub])};
}
export const sender=signer(0),recipient=signer(32),now=1800000100,domain='https://reclaim.example';
export const request={version:1,domain,network:'testnet',transactionHash:'a'.repeat(64),operationIndex:0,
 originalSender:sender.account,recipient:recipient.account,asset:{type:'native'},originalAmount:'12.3456789',
 requestedAmount:'12',returnDestination:sender.account,nonce:'1'.repeat(64),issuedAt:now-100,expiresAt:now+200};
export function signBytes(key,bytes){return sign(null,Buffer.from(bytes),key).toString('base64');}
export const requestSignature=signBytes(sender.key,requestSigningBytes(request));
export async function signedEnvelope({withReceipt=true}={}){
 const digest=await recoveryRequestDigest(request);
 const attestation={version:1,domain,network:'testnet',requestDigest:digest,transactionHash:'b'.repeat(64),operationIndex:0,
  sender:recipient.account,destination:sender.account,asset:{type:'native'},amount:'5.5',observedAt:now-10};
 return {request,signature:requestSignature,...(withReceipt?{receipts:[{attestation,signature:signBytes(recipient.key,receiptSigningBytes(attestation))}]}:{})};
}
