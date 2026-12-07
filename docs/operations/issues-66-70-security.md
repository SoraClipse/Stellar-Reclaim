# Security and operations features — Issues #66–#70

These independent Testnet-first backend modules extend the existing SQLite infrastructure. They do not initiate payments, reverse transactions or claim mainnet/live production readiness. Authenticate wallet principals and authorize workers **before** calling privileged ports. SQLite worker sharing is supported only on the same host with a single, private durable database path.

## #66 — Persistent quotas
`PersistentQuotaAdapter('/private/limits.sqlite')` provides `check(scope, identity, limit, windowMs)` and `prune()`. Quota consumption uses `BEGIN IMMEDIATE` to serialize separate workers. Scope and identity are hashed as a 64-hex database key, with bounded identity, scope, limit, time-window and overall key cardinality. Expired windows are reset, and expired records can be pruned. Lock contention and storage errors fail closed. Use the same file for all local workers and treat denial as HTTP 429; never log raw identities or return key-existence detail. The previous `DistributedLimiter` remains backward compatible; this is the separately testable quota adapter.

## #67 — Session lifecycle
`SessionLifecycle(db,{now})` implements hashed bearer issuance, bounded 15-minute TTL, network/origin binding and atomically revocable sessions. The existing `/v2/auth` route now creates the session through this module; `POST /v2/logout` requires an authenticated bearer and immediately deletes its token hash. Subsequent use and replay return 401, including after restart. No request body or token is logged. Logout is added to operations-server's redacted route allowlist; other active sessions are unaffected.

## #68 — Structured audit logging
`StructuredAuditLog(db,{now,retentionSeconds,write})` records only allowlisted actions/outcomes, a generated or validated hexadecimal correlation ID and time. Untrusted extra fields—wallet identity, headers, notes, signed payloads or credentials—are discarded before persistence. API events cover session issuance/logout, verified request creation, consent and refunds. `prune()` retains up to the configured window (default 30 days; maximum 90); schedule cleanup on the same host. Do not use general-purpose exception strings as log fields, and configure secure log access controls.

## #69 — Durable background jobs
`DurableJobQueue(db,{now,maxAttempts,leaseSeconds,retrySeconds})` supplies `enqueue({kind,key,payload,runAt})`, `lease({kind})`, `complete({jobId,leaseToken,success})`, `state(jobId)` and `deadLetters()`. Atomic SQLite leases fence competing workers. Idempotency hashes of `[kind,key]` prevent duplicate submissions; conflicting payloads fail closed. Exponential retry has a configured maximum, with durable dead-letter status. Restart recovery automatically reclaims expired leases. **At-least-once delivery is not exactly-once external side effects:** handlers must use `jobId` as their downstream idempotency key. No live worker is started automatically.

## #70 — Encrypted backup and isolated restore
`createEncryptedBackup(source,destination,{passphrase})` snapshots SQLite consistently using the existing verified `VACUUM INTO` adapter and stores authenticated AES-256-GCM ciphertext. Each envelope contains fresh random scrypt salt and GCM nonce; the passphrase is never stored. `restoreEncryptedBackup(backup,newDestination,{passphrase})` refuses overwrite, verifies the GCM tag, checks full SQLite integrity and confirms schema version. `isolatedRestoreDrill` validates recovery in a temporary private directory. Both the source/backup and destination directories must be private. **Never restore over a running API database.** Supply the passphrase out of band, for example via an operator's protected secret manager; do not put it into logs, issue comments, GitHub actions or command-line arguments.

### Recovery objectives
**RPO:** target 24 hours with daily successful encrypted snapshots and off-host retention; actual loss of data can be up to the interval since the most recent successful snapshot, so choose a shorter interval if needed. **RTO:** operational target 2 hours to isolate, validate, decrypt and bring an approved instance online; this is a planning target, not a measured incident guarantee. Validate both objectives with periodic timed drills, secure backups of the quota and recovery files as required, and separate site-level controls. Keep at least two prior successful archives and rotate passphrases under the organization's policy.

## CI, acceptance and evidence
Run `bash scripts/verify.sh` for frozen pnpm install, lint, typecheck, all tests and build, plus `corepack pnpm audit --audit-level high`. Feature tests cover quotas, logout, audit redaction, job leases and encrypted restore. GitHub Actions for `feat/issues-66-70-*` runs the same checks. A passing run establishes only scoped deterministic tests, not a security audit or real wallet/network demonstration.

**Validation evidence:** The actual GitHub Actions URL, pass/fail counts and final upstream comparison belong in the PR description after the final run; do not invent test outcomes.
