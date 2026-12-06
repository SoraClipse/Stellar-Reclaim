import {runLedgerObserverOnce} from '../apps/api/src/reconciliation-runner.mjs';
const {RECLAIM_DB_PATH,RECLAIM_START_LEDGER,RECLAIM_MAX_BATCHES='1'}=process.env;
const startLedger=Number(RECLAIM_START_LEDGER),max=Number(RECLAIM_MAX_BATCHES);
if(!RECLAIM_DB_PATH||RECLAIM_DB_PATH===':memory:'||!Number.isSafeInteger(startLedger)||startLedger<1||
  !Number.isSafeInteger(max)||max<1||max>20)
  throw new Error('Set a persistent RECLAIM_DB_PATH and valid RECLAIM_START_LEDGER and RECLAIM_MAX_BATCHES (1..20)');
for(let i=0;i<max;i++){
  const result=await runLedgerObserverOnce({dbPath:RECLAIM_DB_PATH,startLedger});
  console.log(JSON.stringify(result));
  if(result.status!=='advanced')break;
}
