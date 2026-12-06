# Opt-in two-provider automatic Testnet refund reconciliation (Issue #34)

**Safety status:** development-stage, no production deployment/audit, no submitted transfers or wallet custody. A normal API startup does **not** start this worker. The existing manual `POST /v2/refunds` proof path remains operational. Automatic crediting is allowed only for **already accepted** voluntary recovery requests whose original payments and return transfers are corroborated by two independently configured Horizon services.

## Activation and bounded replay

Provide a durable SQLite file shared with the API, a **verified historical starting ledger**, and an independently operated second **Testnet Horizon API** endpoint supporting the same Horizon ledger, operation and transaction routes. The supplied secondary endpoint is not a default; selecting, vetting, and confirming independent administration remains an operator obligation. Do not count two URLs backed by one provider as independent. Configure TLS, DNS restrictions, egress allowlisting and monitoring outside the application.

```sh
export RECLAIM_DB_PATH=./reclaim-testnet.sqlite
export RECLAIM_START_LEDGER=123456
export RECLAIM_SECONDARY_HORIZON_ORIGIN=https://YOUR-INDEPENDENT-HORIZON.example.org
export RECLAIM_PROVIDERS_INDEPENDENT=yes
export RECLAIM_AUTO_REFUNDS_ENABLED=true
export RECLAIM_MAX_BATCHES=1
node --experimental-strip-types scripts/reconcile-refunds-once.mjs
```

The secondary URL and starting ledger above are **placeholders**, not verified live services or a recommended start point. In particular, the starting ledger must predate every eligible return transfer. The worker will never choose the latest ledger as a silent starting point: doing so could skip historical refunds.

Each run scans at most **three ledgers per batch**, at most **five batches**, with bounded operation pagination inherited from `HorizonLedgerPageSource` (up to 2,000 operations per ledger). The script stops immediately on disagreement, an outage, a missing ledger, lost history, malformed records, an expired lease or an ambiguous claim. It never submits transactions or retries indefinitely. To continue, run the command again after investigating the cause.

## What is verified and committed

1. Both providers must agree on the complete ordered ledger page, ledger hash chain and all observed normalized classic payments. The existing Horizon adapters check Testnet passphrases, individual successful transaction operations, ledger headers and bounded operation pagination. Different provider heads are allowed only if both actually provide the complete same page.
2. For each observed transfer potentially matching a signed, accepted recovery request, re-fetch **both** the original and the return transfer from **both** providers using `corroboratePayment`. Reject wrong network, unsupported path payments, source/destination or muxed identity mismatches, asset code/issuer mismatch, amount mismatch, original payment at/after the refund ledger, or evidence that differs from the scanned page.
3. Require a **Stellar hash memo** on the refund transaction whose 32 raw bytes equal the recovery request's 64-character hex digest. Both providers must return the exact corresponding Base64 memo. This prevents an unrelated transfer between the same accounts using the same asset from being misattributed. Plain text memos, no memo, a different request digest or disagreement **never** qualify for automatic refund credit. The manually submitted `/v2/refunds` proof route remains available for legitimately verified transfers without this explicit memo.
4. Refuse automatic attribution if **more than one accepted request** could claim the refund. A refund with no matching accepted request is merely observed, never credited. No accepted request is treated as paid without a real matched operation.
5. Inside a **single fenced SQLite transaction**, write observed payment fingerprints, globally unique verified refund operation IDs, enforce the exact requested stroop cap under concurrency, store separate corroboration metadata and advance the hash-anchored ledger checkpoint. A crash, replay conflict, overpayment, timeout or second worker cannot commit only part of the state.
6. The public `GET /v2/receipts/<digest>` adds `corroboratedRefunds` containing the verified operation hash/index, ledger sequence/hash, source identifiers and `verification: two_provider_agreement`. This is *provider agreement evidence*, **not cryptographic proof** that either endpoint is honest. Existing manually verified receipts may have an empty `corroboratedRefunds` array.

## Operational constraints and incident response

- An independent operator must confirm the configured second provider is truly separately administered and retains the required ledger history. Credentials are never part of URLs; reject loopback, plaintext HTTP, arbitrary ports and embedded paths for an explicitly configured public second origin. DNS pinning/egress policy is outside this repository.
- A Testnet reset or a historical retention gap must **stop** the worker. Never reset the cursor to a newer ledger to make a failed job pass. Restore a trusted anchor from independently checked historical data and replay under a documented incident procedure.
- Re-running over the same trusted ledger range is safe for previously credited operation IDs: the refund store deduplicates across all requests and the evidence store detects conflicting source metadata.
- **Late acceptance:** payments observed *before* recipient acceptance cannot be automatically retro-credited by this forward-only worker. An operator must re-anchor and replay the relevant historic window after verifying that it is still available; this remains a readiness limitation.
- **Ambiguous transfer attribution or surplus payments:** stop and require human review; do not auto-assign funds to whichever request was created first. This worker is **not** a general ledger indexer and does not claim arbitrary payment attribution.
- **Finality and trust:** Horizon serves closed ledger data, but provider agreement is not a proof of full network consensus or archival completeness. No production SLA, backup/restore, mainnet behavior or independently verified real Testnet transfer evidence is established here.
- Keep the database and WAL protected. Source identifiers and operation hashes and source identifiers may be visible in receipts; do not include bearer tokens, signing keys, personal notes or raw account secrets.

## Verification

Run `node --experimental-strip-types --test apps/api/test/automatic-refunds.test.mjs` for synthetic Testnet fault-injection tests, `corepack pnpm test` for repository tests, and `bash scripts/verify.sh` for CI-equivalent verification.

The synthetic suite covers 4+6 partial refunds, idempotent rewind/restart, conflicting ledger pages, provider timeout, transactional overpayment rollback, no-consent behavior, ambiguous requests, missing/reordered ledger, unsupported path-payment representation, overlapping leases, and invalid provider configuration.

**Real Testnet evidence remains outstanding:** to satisfy the original P0 acceptance criterion, produce an explicitly consented sender-to-recipient Testnet transaction plus matching independent return transfer(s), capture both independent providers' transaction/ledger records, safely redact sensitive identifiers, validate the receipts against both sources, and publish a reproducible signed-off evidence report. Do not replace this with mocked data or claim production readiness.
