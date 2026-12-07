/** Issue #86: HTTPS-only staging smoke with no wallet secrets or transfers.
 * Does not imply a deployment happened unless operators record a real endpoint.
 */
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
export function validateStagingOrigin(value){
 if(typeof value!=='string'||value.length>255||!/^https:\/\//.test(value))throw Error('HTTPS staging origin required');
 const url=new URL(value);
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/'||
  url.port||!url.hostname.includes('.')||url.hostname.endsWith('.local')||url.hostname.endsWith('.test')||
  ['localhost','127.0.0.1'].includes(url.hostname))throw Error('Public HTTPS staging origin required');
 return url.origin;
}
export async function smokeHttpsStaging(origin,{fetcher=fetch,timeoutMs=5000}={}){
 const trusted=validateStagingOrigin(origin);
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000)throw Error('Invalid timeout');
 let response;
 try{response=await fetcher(trusted+'/health',{method:'GET',redirect:'error',signal:AbortSignal.timeout(timeoutMs),headers:{accept:'application/json'}});}
 catch{return {ok:false,reason:'connection_failure',httpsVerified:false,testnetVerified:false};}
 if(!response||response.status!==200||response.redirected||response.url&&new URL(response.url).origin!==trusted)
  return {ok:false,reason:'unexpected_response',httpsVerified:false,testnetVerified:false};
 let data;try{data=await response.json();}catch{return {ok:false,reason:'invalid_json',httpsVerified:false,testnetVerified:false};}
 const headersOk=response.headers?.get('strict-transport-security')?.includes('max-age')===true&&
  response.headers?.get('cache-control')==='no-store'&&response.headers?.get('x-content-type-options')==='nosniff';
 const testnet=data?.network==='testnet'&&data?.status==='ok';
 return {ok:!!headersOk&&testnet,reason:headersOk&&testnet?'verified_staging_health':'staging_mismatch',
  httpsVerified:!!headersOk,testnetVerified:testnet,settlementVerified:false};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const result=await smokeHttpsStaging(process.env.RECLAIM_STAGING_ORIGIN);
  console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;
 }catch(e){console.error(String(e?.message));process.exitCode=1;}
}
