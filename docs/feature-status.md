# Feature status and evidence ledger — Issue #88

Snapshot baseline: upstream `ebad59a2e69c92d0e60003c40f89b3c20c61a2dc`, December 7, 2026. `Implemented` describes repository code, not an externally audited deployment.

| Area | Status | Evidence and gap |
| --- | --- | --- |
| Exact classic payment / stroop matching | Implemented and unit-tested | `packages/ledger/test`; limited matching to supported operation types |
| Canonical request + consent | Implemented and unit-tested | `packages/protocol/test`, `apps/api/test/secure-service.test.mjs`; real wallet/operator interoperability not proven by unit fixtures |
| Testnet signed API | Implemented locally | `apps/api/src/secure-service.mjs`, durable SQLite, restricted `operations-server.mjs`; no claim of public live deployment |
| Recipient browser workspace | Implemented at prototype/preview level | `apps/web` and tests; hosted end-to-end integration verification still separate |
| Automatic refund transfer submission | **Not implemented** | Must remain recipient-controlled in wallet; ledger transaction cannot be reversed |
| Durable verified refund receipts | Implemented for independently verified existing operations | `apps/api/src/refund-store.mjs`; provider-diverse live evidence is separate |
| Read-only ledger observation | Opt-in component implemented | `apps/api/src/reconciliation-runner.mjs`; no default deployed worker or guaranteed independent-provider audit |
| Private notification preferences | Implemented component | `apps/api/src/notifications`; no broad external push deployment claimed |
| Docker hardened Testnet API | Configured in this branch | `deploy/Dockerfile.api`, `deploy/compose.yaml`; **real image build and restart need Docker-enabled operator evidence** |
| Public Testnet staging TLS | Prepared, **not deployed/verified** | `scripts/staging-https-smoke.mjs`; requires real domain/certificate/external host |
| Operations monitoring | Implemented as private adapter | `apps/api/src/operations-monitor.mjs`; alert routing and live worker health require operator integration |
| Versioned releases | Dry-run automation in this branch | `scripts/release-dry-run.mjs`; final release publishing manually gated |
| Live Testnet payment evidence | Limited public read-only payment checks recorded | `docs/verification/evidence-2026-11-04.md`; not a full signed Testnet recovery flow |
| Audited production/mainnet system | **Not released** | Independent review and authorization outstanding |

## Fresh clone validation

Use a clean clone with Node.js 22.16.0 and Corepack/pnpm 9.15.9:

```sh
git clone https://github.com/SoraClipse/Stellar-Reclaim.git
cd Stellar-Reclaim
corepack enable
bash scripts/verify.sh
corepack pnpm audit --audit-level high
```

For review of the **unmerged contribution branch**, fetch `adebimpeabdulkabir6-boop:feat/issues-85-89-deployment-quality` as a separate branch and run the same checks. Record the exact Git commit SHA and full CI URL. A passing GitHub Actions clean checkout validates reproducibility of this branch but is not proof of a public deployment. Never claim a clean clone was independently validated before actual runner evidence exists.

## Contribution standards

See `CONTRIBUTING.md` and `docs/contributor-guide-v2.md`. Every issue must have its own acceptance checks. Do not use `Closes #N` unless *all* conditions—including operator-only live evidence where explicitly required—have actually been met. Credentials belong in protected operators' secret managers, not PR descriptions. Network tests must distinguish mocked probes from real TLS, real Horizon and real wallet signatures.
