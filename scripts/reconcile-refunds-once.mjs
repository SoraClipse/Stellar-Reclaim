/** Explicitly enabled, bounded automatic Testnet refund verification.
 * NEVER runs from API startup and NEVER executes a payment.
 */
import {HorizonLedgerPageSource} from '../packages/ledger/src/reconcile.ts';
import {isTrustedPublicHorizonOrigin} from '../packages/ledger/src/client.ts';
import {runAutomaticRefundBatch} from '../apps/api/src/automatic-refunds.mjs';

const {
 RECLAIM_DB_PATH,RECLAIM_START_LEDGER,RECLAIM_SECONDARY_HORIZON_ORIGIN,
 RECLAIM_AUTO_REFUNDS_ENABLED,RECLAIM_PROVIDERS_INDEPENDENT,
 RECLAIM_MAX_BATCHES='1'
}=process.env;
const startLedger=Number(RECLAIM_START_LEDGER),maxBatches=Number(RECLAIM_MAX_BATCHES);
const primaryId='https://horizon-testnet.stellar.org',secondaryId=RECLAIM_SECONDARY_HORIZON_ORIGIN;
if(RECLAIM_AUTO_REFUNDS_ENABLED!=='true'||RECLAIM_PROVIDERS_INDEPENDENT!=='yes'||
 !RECLAIM_DB_PATH||RECLAIM_DB_PATH===':memory:'||
 !Number.isSafeInteger(startLedger)||startLedger<1||
 !Number.isSafeInteger(maxBatches)||maxBatches<1||maxBatches>5||
 !isTrustedPublicHorizonOrigin(secondaryId)||secondaryId===primaryId)
 throw Error('Explicit enablement, attested independently operated secondary HTTPS Horizon, persistent DB, trusted start ledger and max 1..5 batches required');
const first=new HorizonLedgerPageSource();
const second=new HorizonLedgerPageSource({origin:secondaryId,trustedSecondaryOrigin:true});
const primary={id:primaryId,source:first,client:first.client};
const secondary={id:secondaryId,source:second,client:second.client};
for(let i=0;i<maxBatches;i++){
 const outcome=await runAutomaticRefundBatch({
  dbPath:RECLAIM_DB_PATH,startLedger,primary,secondary,maxLedgers:3
 });
 console.log(JSON.stringify(outcome));
 if(outcome.status!=='advanced')break;
}
