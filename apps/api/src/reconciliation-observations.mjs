/** Durable, append-only observations. Never interpret observed transfers as refunds. */
import {createHash} from 'node:crypto';

export class ReconciliationObservationError extends Error {
  constructor(code){super(code);this.name='ReconciliationObservationError';this.code=code;}
}
export class ReconciliationObservations {
  constructor(db){
    this.db=db;
    db.exec(`CREATE TABLE IF NOT EXISTS reconciliation_observations (
      network TEXT NOT NULL CHECK(network='testnet'),
      transaction_hash TEXT NOT NULL CHECK(length(transaction_hash)=64),
      operation_index INTEGER NOT NULL CHECK(operation_index>=0),
      ledger_sequence INTEGER NOT NULL CHECK(ledger_sequence>0),
      ledger_hash TEXT NOT NULL CHECK(length(ledger_hash)=64),
      payment_sha256 TEXT NOT NULL CHECK(length(payment_sha256)=64),
      observed_at INTEGER NOT NULL,
      PRIMARY KEY(network,transaction_hash,operation_index)
    );`);
    this.insert=db.prepare(`INSERT INTO reconciliation_observations
      (network,transaction_hash,operation_index,ledger_sequence,ledger_hash,payment_sha256,observed_at)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(network,transaction_hash,operation_index) DO NOTHING`);
    this.lookup=db.prepare(`SELECT ledger_sequence,ledger_hash,payment_sha256 FROM reconciliation_observations
      WHERE network=? AND transaction_hash=? AND operation_index=?`);
  }
  /** MUST be called inside a fenced checkpoint transaction. */
  applyObservedPage(ledgers,at){
    if(!Number.isSafeInteger(at)||at<0)throw new ReconciliationObservationError('invalid_time');
    for(const ledger of ledgers){
      for(const payment of ledger.payments){
        const hash=createHash('sha256').update(JSON.stringify(payment)).digest('hex');
        const result=this.insert.run('testnet',payment.transactionHash,payment.operationIndex,ledger.sequence,ledger.hash,hash,at);
        if(result.changes===0){
          const stored=this.lookup.get('testnet',payment.transactionHash,payment.operationIndex);
          if(!stored||stored.ledger_sequence!==ledger.sequence||stored.ledger_hash!==ledger.hash||stored.payment_sha256!==hash)
            throw new ReconciliationObservationError('conflicting_observation');
        }
      }
    }
  }
}
