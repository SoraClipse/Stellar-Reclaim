/** Testnet v1 SDK integration example. All API calls are mocked.
 * Generates a disposable public key in memory; never sends transactions.
 */
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {createWalletSdk,sampleWalletAdapter} from '../../packages/wallet-sdk/src/index.ts';
import {PASSPHRASE} from '../../packages/core/src/index.ts';
export const MOCK_ORIGIN='http://127.0.0.1:8787';
export const MOCK_NOW=1770000010;
function address(publicKey){
 const data=Buffer.concat([Buffer.from([48]),publicKey.export({format:'der',type:'spki'}).subarray(-32)]);
 let crc=0;
 for(const byte of data){crc^=byte<<8;for(let k=0;k<8;k++)crc=(crc&32768)?((crc<<1)^0x1021)&65535:(crc<<1)&65535;}
 let bits=0,value=0,out='';const abc='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
 for(const byte of [...data,crc&255,crc>>8]){value=(value<<8)|byte;bits+=8;while(bits>=5){bits-=5;out+=abc[(value>>>bits)&31];}}
 if(bits)out+=abc[(value<<(5-bits))&31];return out;
}
export function createMockEnvironment(){
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),account=address(publicKey);
 const signMessage=async bytes=>{
  const message=Buffer.concat([Buffer.from('Stellar Signed Message:\n'),Buffer.from(bytes)]);
  return sign(null,createHash('sha256').update(message).digest(),privateKey).toString('base64');
 };
 const challenge={version:1,domain:MOCK_ORIGIN,network:'testnet',networkPassphrase:PASSPHRASE.testnet,
  account,nonce:'c'.repeat(64),issuedAt:MOCK_NOW-10,expiresAt:MOCK_NOW+200};
 const message='stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify(challenge);
 const request={digest:'a'.repeat(64),network:'testnet',transactionHash:'b'.repeat(64),
  operationIndex:0,requestedAmount:'4',asset:{type:'native'},status:'requested',expiresAt:MOCK_NOW+900};
 const calls=[];
 const transport=async (url,init)=>{
  const path=new URL(url).pathname;calls.push({path,method:init.method});
  let result;
  if(path==='/v2/challenges')result={challenge,message};
  else if(path==='/v2/auth')result={token:'d'.repeat(64),tokenType:'Bearer',expiresIn:900,network:'testnet'};
  else if(path==='/v2/inbox')result={requests:[request]};
  else if(path==='/v2/decisions'){
   const body=JSON.parse(init.body);
   if(body.digest!==request.digest||body.decision!=='accept'||typeof body.signature!=='string')
    return new Response(JSON.stringify({error:'invalid_decision'}),{status:400,headers:{'content-type':'application/json'}});
   result={digest:request.digest,status:'accept',requiresSeparatePayment:true,refundVerified:false};
  }else throw Error('Unexpected mock endpoint');
  return new Response(JSON.stringify(result),{status:200,headers:{'content-type':'application/json'}});
 };
 const sdk=createWalletSdk({origin:MOCK_ORIGIN,network:'testnet',wallet:sampleWalletAdapter(account,signMessage),
  now:()=>MOCK_NOW,fetch:transport});
 return {sdk,calls,request,account};
}
export async function runExample(){
 const environment=createMockEnvironment();
 const requests=await environment.sdk.inbox();
 const consent=await environment.sdk.decide(requests[0],'accept');
 return {sdkVersion:environment.sdk.version,network:'testnet',requests:requests.length,
  consent:consent.status,requiresSeparatePayment:consent.requiresSeparatePayment,
  refundVerified:consent.refundVerified,paths:environment.calls.map(c=>c.path),mocked:true};
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url)
 console.log(JSON.stringify(await runExample(),null,2));
