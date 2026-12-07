# Issues #61–65 — receipts, account aggregates, memo corroboration, workers and independent providers

All modules are Testnet-first and avoid signing, sending payments, custody, or
claiming irreversible recovery. The new tests are deterministic and use a local
SQLite database and mock Horizon providers: they are **not** live Testnet proof.

## #61 Verifiable receipt
Use `serializeReceiptFromStorage(db, digest)` only on a trusted server and
expose it only after the requester has been authorized. It derives status and
operation identities from durable `verified_refunds` rows, includes available
two-provider provenance, and emits a deterministic SHA-256 integrity digest.
`verifyReceiptIntegrity(receipt)` detects tampering **given a trusted digest**.
A self-computed unkeyed checksum cannot authenticate the server; do not portray
the checksum as a digital signature or Stellar network attestation.
Signed notes and raw private request content are excluded. Consent and
settlement are always separate properties.

## #62 Account-scoped analytics
`new RecoveryAnalytics(db).forAccount(authenticatedPrincipal)` uses a bounded
account-scoped SQLite query, not a user-selected request list. Values are
aggregated as integer stroops and segmented by native XLM or full
`code:issuer`. Only bucket totals and counts are emitted—never private
digests, memos, account history or notes. Derive the principal from an
authenticated session and never use a freely supplied account parameter.

## #63 Payment references
`matchPaymentReference` only corroborates an existing independently verified
`transactionHash` + zero-based `operationIndex`. A hash memo alone cannot
select the operation or authorize a refund. Multiple matching accepted
candidates yield `ambiguous` and require explicit human confirmation.

## #64 Reconciliation retry
`runReconciliationWithRetry` allows at most three retries for explicitly
recognized transient provider failures. Durable fenced checkpoints, atomic
persistence and safe replay remain in `ReconciliationState` and the existing
`runReconciliationBatch` / `runAutomaticRefundBatch` paths. The provided
runner is a library policy, not a newly deployed background daemon. Calls
must be scheduled explicitly by operators and restart from the durable cursor.

## #65 Quorum
`validateIndependentProviders` requires two separately named, explicitly
attested provider operators and distinct trusted HTTPS origins. The
`corroborateLedgerPage` adapter records source metadata and fails closed on
disagreement, unavailable provider, invalid bounds or malformed hashes.
Independently administered endpoints are a real-world **operator
attestation**, not something mock tests, URL strings or the tool can prove.

Run:
```sh
corepack enable
corepack pnpm install --frozen-lockfile
bash scripts/verify.sh
corepack pnpm audit --audit-level high
```

Security limitations: a SHA-256 receipt checksum without an independently
trusted reference is not sender authentication, two providers do not establish
consensus, and neither these fixtures nor passing CI constitute deployed
end-to-end Testnet evidence.
