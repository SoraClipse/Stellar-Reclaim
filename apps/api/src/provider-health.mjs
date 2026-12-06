import {PASSPHRASE} from '../../../packages/core/src/index.ts';

// Opt-in operator-side Horizon health probe. Never used to certify settlement
// or unlock refunds; status and latency contain no provider internals.
export async function checkTestnetProvider({url,fetcher=fetch,now=()=>Date.now(),timeoutMs=1500}={}){
 const origin=new URL(url);
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=='/')throw Error('Dedicated HTTPS Horizon root required');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>5000)throw Error('Invalid health probe timeout');
 const start=now();
 try{
  const response=await fetcher(origin.href,{method:'GET',headers:{accept:'application/json'},signal:AbortSignal.timeout(timeoutMs),redirect:'error'});
  if(!response.ok)return {healthy:false,network:'testnet',durationMs:Math.max(0,now()-start),reason:'provider_unavailable'};
  const body=await response.json();
  const valid=body&&typeof body==='object'&&body.network_passphrase===PASSPHRASE.testnet&&typeof body.horizon_version==='string';
  return {healthy:!!valid,network:'testnet',durationMs:Math.max(0,now()-start),reason:valid?'verified_testnet':'network_mismatch'};
 }catch{
  return {healthy:false,network:'testnet',durationMs:Math.max(0,now()-start),reason:'provider_unavailable'};
 }
}
