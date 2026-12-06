/** Evidence metadata is recorded only after both independently configured
 * providers agreed and the refund was durably credited. It is NOT cryptographic
 * proof of either provider's honesty.
 */
export class ReconciliationEvidence {
 constructor(db){
  this.db=db;
  db.exec(`CREATE TABLE IF NOT EXISTS reconciliation_refund_evidence(
    network TEXT NOT NULL CHECK(network='testnet'),
    transaction_hash TEXT NOT NULL CHECK(length(transaction_hash)=64),
    operation_index INTEGER NOT NULL CHECK(operation_index>=0),
    request_digest TEXT NOT NULL REFERENCES recovery_requests(digest) ON DELETE RESTRICT,
    ledger_sequence INTEGER NOT NULL CHECK(ledger_sequence>0),
    ledger_hash TEXT NOT NULL CHECK(length(ledger_hash)=64),
    primary_provider TEXT NOT NULL,
    secondary_provider TEXT NOT NULL,
    verified_at INTEGER NOT NULL,
    PRIMARY KEY(network,transaction_hash,operation_index)
  );
  CREATE INDEX IF NOT EXISTS evidence_request ON reconciliation_refund_evidence(request_digest);`);
  this.insert=db.prepare(`INSERT OR IGNORE INTO reconciliation_refund_evidence
    (network,transaction_hash,operation_index,request_digest,ledger_sequence,ledger_hash,
     primary_provider,secondary_provider,verified_at) VALUES(?,?,?,?,?,?,?,?,?)`);
  this.get=db.prepare(`SELECT request_digest,ledger_sequence,ledger_hash,primary_provider,secondary_provider
    FROM reconciliation_refund_evidence WHERE network=? AND transaction_hash=? AND operation_index=?`);
  this.byRequest=db.prepare(`SELECT transaction_hash,operation_index,ledger_sequence,ledger_hash,
    primary_provider,secondary_provider,verified_at FROM reconciliation_refund_evidence
    WHERE request_digest=? ORDER BY ledger_sequence,transaction_hash,operation_index`);
 }
 record({network,transactionHash,operationIndex,digest,ledgerSequence,ledgerHash,primaryProvider,secondaryProvider,verifiedAt}){
  if(!this.db.isTransaction)throw Error('evidence_requires_transaction');
  if(network!=='testnet'||!/^[0-9a-f]{64}$/.test(transactionHash)||
    !Number.isSafeInteger(operationIndex)||operationIndex<0||
    !/^[0-9a-f]{64}$/.test(digest)||!Number.isSafeInteger(ledgerSequence)||ledgerSequence<1||
    !/^[0-9a-f]{64}$/.test(ledgerHash)||!Number.isSafeInteger(verifiedAt)||verifiedAt<0||
    typeof primaryProvider!=='string'||!primaryProvider||primaryProvider.length>200||
    typeof secondaryProvider!=='string'||!secondaryProvider||secondaryProvider.length>200||
    primaryProvider===secondaryProvider)throw Error('invalid_provider_evidence');
  this.insert.run(network,transactionHash,operationIndex,digest,ledgerSequence,ledgerHash,
    primaryProvider,secondaryProvider,verifiedAt);
  const actual=this.get.get(network,transactionHash,operationIndex);
  if(!actual||actual.request_digest!==digest||actual.ledger_sequence!==ledgerSequence||
    actual.ledger_hash!==ledgerHash||actual.primary_provider!==primaryProvider||
    actual.secondary_provider!==secondaryProvider)throw Error('conflicting_provider_evidence');
 }
 forRequest(digest){
  return this.byRequest.all(digest).map(row=>({
   transactionHash:row.transaction_hash,operationIndex:row.operation_index,
   ledgerSequence:row.ledger_sequence,ledgerHash:row.ledger_hash,
   verification:'two_provider_agreement',memoBound:true,providers:[row.primary_provider,row.secondary_provider],
   verifiedAt:row.verified_at
  }));
 }
}
