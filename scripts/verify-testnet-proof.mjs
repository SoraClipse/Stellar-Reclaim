/** Strict read-only live proof verifier; no signature generation, key handling, or writes to Stellar. */
import {readFileSync} from 'node:fs';
import {StellarLedgerClient,isTrustedPublicHorizonOrigin} from '../packages/ledger/src/client.ts';
import {verifyTestnetEvidence} from '../tests/e2e/verify-evidence.mjs';

const secondaryOrigin=process.env.RECLAIM_SECONDARY_HORIZON_ORIGIN;
if(!isTrustedPublicHorizonOrigin(secondaryOrigin)||
 secondaryOrigin==='https://horizon-testnet.stellar.org')
 throw Error('A genuinely independently administered, HTTPS Testnet Horizon origin must be explicitly configured');
if(process.env.RECLAIM_INDEPENDENCE_ATTESTED!=='yes')
 throw Error('Operator must attest secondary provider is separately administered, not another alias for one backend');
let raw;
if(process.env.RECLAIM_EVIDENCE_B64){
 if(process.env.RECLAIM_EVIDENCE_FILE)throw Error('Choose only one evidence source');
 const b64=process.env.RECLAIM_EVIDENCE_B64;
 if(b64.length>16384||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64))
  throw Error('Invalid bounded Base64 evidence bundle');
 raw=Buffer.from(b64,'base64').toString('utf8');
}else{
 const file=process.env.RECLAIM_EVIDENCE_FILE;
 if(!file)throw Error('Supply a local public-signature-only JSON manifest via RECLAIM_EVIDENCE_FILE');
 raw=readFileSync(file,'utf8');
}
if(Buffer.byteLength(raw)>12000)throw Error('Evidence bundle exceeds 12KB');
const payload=JSON.parse(raw);
if(/"(?:secret|seed|private[_-]?key|mnemonic)"\s*:/i.test(raw))
 throw Error('Private signing material is prohibited in evidence bundles');
const primary=new StellarLedgerClient('testnet');
const secondary=new StellarLedgerClient('testnet',fetch,2,7000,secondaryOrigin,true);
const report=await verifyTestnetEvidence(payload,{primary,secondary});
console.log(JSON.stringify(report,null,2));
