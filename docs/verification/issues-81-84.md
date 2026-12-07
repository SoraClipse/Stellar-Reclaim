# Issues #81–84: reproducible quality and deployment verification

## #81 Browser E2E
Run `corepack pnpm install --frozen-lockfile`, `corepack pnpm web:build`, `corepack pnpm exec playwright install --with-deps chromium` (on a supported OS such as Ubuntu 24.04), then `corepack pnpm browser:e2e`.
The Playwright Chromium suite tests the compiled browser app over a loopback-only local server; it verifies public navigation, keyboard focus, reduced-motion/mobile and deterministic unavailable/wrong-network mock-wallet failures plus a throwaway-key SEP-53 mock wallet authentication and protected inbox flow. It does not use production wallet secrets, send real payments or claim live wallet-extension execution. The tests fail if the app cannot load.

## #82 Adversarial security
Run `corepack pnpm security:adversarial`. The seeded 256-case mutation corpus plus forgery, domain/nonce/network binding, atomic replay and concurrent settlement tests use throwaway keys and temporary local SQLite. Their purpose is defense regression, not a formal audit or proof of an exhaustive vulnerability absence.

See [the explicit adversarial findings and limitations](../security/adversarial-findings-81-84.md).

## #83 Live Testnet evidence
Run `RECLAIM_TESTNET_SCENARIO_FILE=tests/fixtures/live-testnet-public.json corepack pnpm verify:testnet:scenario`.
This read-only runner uses actual finalized Testnet transaction hashes recorded in `docs/verification/evidence-2026-11-04.md`. It verifies the exact operation indexes, asset, direction, ledger order, and 10 XLM → 4 + 6 XLM return. No seed, private key or wallet extension is needed. It writes only redacted public operation references, no signatures or wallet addresses. It never reports a signed request, signed consent, second independently administered Horizon or deployed API proof. See issue #36 for those missing prerequisites.

To write the report as a private local file, set `RECLAIM_TESTNET_REPORT_FILE=/path/to/new/report.json`. Never commit a bearer token or a seed.

## #84 Dedicated security scanning
`.github/workflows/security-scanning.yml` installs frozen-lockfile dependencies with pinned Node and pnpm, performs `pnpm audit --audit-level high`, runs adversarial tests, and checks repository source for credential patterns. This prevents obviously committed Stellar seeds/keys or tokens from slipping into CI. `docs/security/security-scanning-triage.md` documents severity, ownership, verification and exceptions; the workflow does not blanket-suppress findings.

## Verification and limitations
`bash scripts/verify.sh` runs lint, typecheck, normal tests, build and diff check. Dedicated GitHub Actions on this branch run Playwright browser tests, offline security tests and live read-only Testnet evidence. Mocked tests must not be counted as live provenance. Security scans are defense-in-depth; they do not substitute for an independent audit.
