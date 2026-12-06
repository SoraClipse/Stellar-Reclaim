import {DatabaseSync} from 'node:sqlite';
import {ReconciliationState} from './reconciliation-state.mjs';
import {ReconciliationObservations} from './reconciliation-observations.mjs';
import {HorizonLedgerPageSource,runReconciliationBatch} from '../../../packages/ledger/src/reconcile.ts';
/** Explicit opt-in, read-only Testnet scanner. No API startup side effects.
 * A durable SQLite file and explicit starting ledger are required.
 */
export async function runLedgerObserverOnce({dbPath,startLedger,now,source}={}){
  if(!dbPath||dbPath===':memory:')throw new TypeError('A durable SQLite database path is mandatory');
  const db=new DatabaseSync(dbPath);
  try{
    db.exec('PRAGMA journal_mode=WAL;PRAGMA busy_timeout=2000;PRAGMA foreign_keys=ON;');
    const checkpoints=new ReconciliationState(db);
    const observations=new ReconciliationObservations(db);
    // Explicit now is for deterministic tests only; production compares lease expiry
    // against a fresh clock after every awaited network page.
    const clock=now===undefined?()=>Math.floor(Date.now()/1000):()=>now;
    return await runReconciliationBatch({source:source??new HorizonLedgerPageSource(),checkpoints,observations,
      startLedger,now:clock(),clock});
  }finally{db.close();}
}
