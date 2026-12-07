# Developer tooling and quality — Issues #76–#80

These are isolated Testnet-first, non-custodial improvements. They do not provide wallet custody, on-chain reversal, guaranteed repayment, or production security certification.

## #76 — Extended offline verification CLI
Existing `packages/cli/src/run.mjs` remains unchanged for compatibility. A second zero-dependency command, `packages/cli/src/verify-tools.mjs`, supports:
```sh
node --experimental-strip-types packages/cli/src/verify-tools.mjs --help
node --experimental-strip-types packages/cli/src/verify-tools.mjs verify-envelope --input ./signed-proof.json --network testnet --domain https://reclaim.example --now 1800000100
node --experimental-strip-types packages/cli/src/verify-tools.mjs verify-receipt --input ./redacted-receipt.json
```
Commands return deterministic JSON and exit 0 (verified), 2 (malformed), 3 (invalid signature), 4 (expired), 5 (scope mismatch), 6 (unsupported) or 7 (invalid attestation). The verifier enforces a 64 KiB maximum input, canonical protocol validation and never declares chain finality. Receipt integrity checks only an unkeyed SHA-256 content digest, **not** cryptographic origin authentication.

## #77 — Opt-in signed recovery webhooks
Use `RecoveryWebhooks(db,{now,lookup,transport})` in `apps/api/src/recovery-webhooks.mjs`. Subscriptions require an authenticated owner at the **calling layer**. `subscribe({owner,origin})` returns a secret once; `enqueue({subscriptionId,key,kind,payload})` deduplicates events; `deliverNext()` leases one item and delivers it. Deliveries include event ID, timestamp and versioned HMAC-SHA256 signature. Consumers should run `WebhookReplayGuard.verifyAndConsume()` to enforce a 5-minute timestamp bound and consume event IDs atomically. A bounded three-attempt retry policy dead-letters failures, with crash-recovered leases.

The transport resolves and validates public DNS addresses, then pins the HTTPS socket to an approved address while preserving hostname TLS certificate verification. Redirects are not followed. Localhost, raw IP targets, private ranges, credentials, paths, ports, URL query and fragment are forbidden. Event payloads are deliberately limited to `requestDigest`, `status`, and `network:'testnet'`; never send account notes, private wallet details or signing material. Test transports are injected solely for deterministic simulations, **not** evidence of a real delivery or public service. This service is an isolated adapter, not an exposed subscription HTTP route; use external authentication and reviewed deployment before operational use.

## #78 — Reproducible SDK example
```sh
node --experimental-strip-types examples/recovery-sdk/mock-demo.mjs
```
Uses `createWalletSdk`, `sampleWalletAdapter`, in-memory disposable Ed25519 key and mocked API responses. The SDK exercises authentication, inbox and recipient decision, and prints `mocked:true` and `refundVerified:false`. See `examples/recovery-sdk/README.md` for real Testnet integration boundaries. No committed private keys or tokens.

## #79 — Standalone developer portal
```sh
node docs/developer-portal/serve.mjs
```
Browse `http://127.0.0.1:8788/`. This no-dependency, loopback-only server presents keyboard-accessible anchored navigation and versioned SDK v1, API v2, offline CLI v1, and webhook v1 quickstarts. It serves no configuration or private files. Tests validate navigation anchor targets and its HTTP responses.

## #80 — Measured critical-path test coverage
```sh
node scripts/coverage-baseline.mjs
```
Targets and test files are listed in `coverage.config.json`. The script invokes Node 22's built-in V8 coverage collector on actual auth, session, refund, settlement and webhook tests, rejects failed tests and missing coverage targets, and reports measured line, branch and function percentages. For a file artifact:
```sh
COVERAGE_REPORT_FILE=coverage-baseline.json node scripts/coverage-baseline.mjs
```
The branch workflow publishes `coverage-baseline.json` as an Actions artifact. This is a **targeted executable baseline**, not an assertion of 100% coverage or all-path production assurance. Regression tests cover session scope/revocation/expiry and settlement consent, duplicate operation, overpayment and atomic rollback. Review line-level gaps and update thresholds after verified measurements.

## Validation and PR readiness
Run `bash scripts/verify.sh` (frozen pnpm install, lint, typechecking, full tests and build) and `corepack pnpm audit --audit-level high`; the `feat/issues-76-80-*` workflow additionally measures V8 coverage and retains a report. Report actual counts and a fresh upstream merge-base check in the PR; do not claim live Testnet transactions or infrastructure penetration testing from deterministic mocks.
