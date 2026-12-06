# Bounded, resumable Testnet ledger observer (Issue #24)

This is an **opt-in read-only observer**. It records finalized-looking Horizon payment observations and their ledger hash-chain checkpoint into the existing durable SQLite file. It does **not** infer recipient consent, match a transfer to a refund request, send money, mark a refund verified, or claim production readiness. The existing authenticated `/v2/refunds` endpoint remains the only implemented method that credits a refund following payment verification.

## How to run

Use Node.js >=22.16.0, a durable `RECLAIM_DB_PATH`, and an explicit **trustworthy** starting ledger sequence. A missing trusted starting sequence must not be silently replaced with the Horizon head: that would skip historic events.

```sh
export RECLAIM_DB_PATH=./reclaim-testnet.sqlite
export RECLAIM_START_LEDGER=123456
node --experimental-strip-types scripts/reconcile-once.mjs
```

The starting value is **illustrative**, not a known correct deployment value. The command scans at most five consecutive ledgers, then returns; execute again to resume. `RECLAIM_MAX_BATCHES` may be set to an integer 1–20 for bounded catch-up. The runner is not attached to API startup, so existing deployments do not start background network scans.

## Integrity and failure behavior

- Only the pinned Testnet Horizon origin is allowed, except explicit HTTPS-loopback test fixtures. Validate the network passphrase before every batch. Each fetched ledger must match its expected sequence and predecessor hash.
- Operations are paginated in ascending numeric paging-token order with a hard cap (2,000 per ledger). The number of retrieved operations must match the Horizon ledger's declared `operation_count`; otherwise the observer **fails closed**.
- A candidate classic payment is re-fetched with `StellarLedgerClient.lookup`; transaction ledger number and exact operation paging token must match before the normalized payment is stored. An unsupported operation is not represented as a payment.
- Checkpoints, ledger hashes, and globally unique observed payment identities persist in **one SQLite transaction** under an expiring, fenced worker lease. A crash rolls back both; two processes cannot advance concurrently. Replays of identical observations are idempotent, while conflicting content fails closed.
- Any invalid, missing, reordered, or forked ledger blocks forward progress. The observer never rewinds automatically. An existing legacy checkpoint with no recorded ledger hash must be reanchored from an independently verified sequence, not silently trusted.

## Trust boundaries

A Horizon ledger is closed by the Stellar consensus protocol, but **one Horizon server is not independent cryptographic proof** that all returned data are accurate or complete. Single-provider querying and local mock tests do not establish live Testnet operation, high availability, deployment, or finality proofs. A separate provider agreement/audit strategy, monitoring of stalled scans, more robust indexing and documented backfill windows are required before considering production use. The initial starting ledger is an explicit operator trust assumption. The observer stores transfer metadata; apply access controls and restrict database file permissions. **Observation is not settlement** and does not update verified refund balances.

Run `node --experimental-strip-types --test packages/ledger/test/reconcile.test.mjs` for failure-injection tests, and `bash scripts/verify.sh` for the complete repository CI-equivalent checks.
