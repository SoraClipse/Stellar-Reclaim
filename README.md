# Stellar Reclaim

**A non-custodial recovery coordination protocol for mistaken Stellar payments.**

[![Stellar](https://img.shields.io/badge/Stellar-Testnet-7B68EE?style=flat-square&logo=stellar)](https://stellar.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8.3-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://github.com/SoraClipse/Stellar-Reclaim/blob/main/package.json)
[![React](https://img.shields.io/badge/React-19.2.0-149ECA?style=flat-square&logo=react&logoColor=white)](https://github.com/SoraClipse/Stellar-Reclaim/blob/main/package.json)
[![Stellar SDK](https://img.shields.io/badge/Stellar%20SDK-16.4.0-6C47FF?style=flat-square&logo=stellar)](https://github.com/SoraClipse/Stellar-Reclaim/blob/main/package.json)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.16-43853D?style=flat-square&logo=nodedotjs&logoColor=white)](https://github.com/SoraClipse/Stellar-Reclaim/blob/main/package.json)
[![Playwright](https://img.shields.io/badge/Playwright-1.57.0-2EAD33?style=flat-square&logo=playwright&logoColor=white)](https://github.com/SoraClipse/Stellar-Reclaim/blob/main/package.json)
[![Network](https://img.shields.io/badge/network-testnet-yellow?style=flat-square)](https://stellar.org/developers)
[![CI](https://github.com/SoraClipse/Stellar-Reclaim/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/SoraClipse/Stellar-Reclaim/actions/workflows/ci.yml)
[![Browser E2E](https://github.com/SoraClipse/Stellar-Reclaim/actions/workflows/browser-e2e.yml/badge.svg?branch=main)](https://github.com/SoraClipse/Stellar-Reclaim/actions/workflows/browser-e2e.yml)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue?style=flat-square)](LICENSE)

Stellar Reclaim gives senders and recipients a structured, verifiable way to coordinate voluntary returns of mistaken payments. It combines Stellar ledger evidence, wallet-signed requests, explicit recipient consent and independently matched refund operations without taking custody of funds.

**Project maturity:** development-stage Testnet implementation. Public Testnet staging is online on Railway; real wallet-extension lifecycle evidence and independent security review remain release gates. Stellar Reclaim cannot reverse a finalized payment, freeze funds, compel repayment or execute transfers on behalf of users.

## Public Testnet staging

[Open Stellar Reclaim on Railway](https://stellar-reclaim-app-testnet.up.railway.app/) · [Staging deployment guide](docs/railway-testnet-deployment.md)

The public HTTPS workspace and protected same-origin Testnet API run in Railway with persistent SQLite storage. The service reached Railway's **online** state with its configured health check; GitHub CI, Browser E2E, dedicated security scanning and the read-only real Testnet scenario passed on the merged deployment commit. This **does not** demonstrate a successfully completed real-wallet Testnet recovery, independent security audit or mainnet release. No payments are executed automatically by Stellar Reclaim.

## Reviewer quick start

1. Open the [live application](https://stellar-reclaim-app-testnet.up.railway.app/) and enter the workspace.
2. Explore the recovery request, recipient inbox and refund verification screens. A supported Testnet wallet is required for authenticated operations.
3. Review the [architecture](#architecture), [capabilities](#capabilities-and-evidence) and [reproducible verification commands](#testing-and-reproducible-evidence).
4. For a complete manual exercise, use two independently controlled Testnet accounts and the [wallet walkthrough](docs/freighter-v2-workspace.md). A finalized original payment and separate voluntary return are required.

### Review evidence

The deployment PR [#122](https://github.com/SoraClipse/Stellar-Reclaim/pull/122) was merged into main. The following checks passed on the merged deployment commit `0677b29b9676155b9b6d3288b80a1e4ce23ab46b`:

- [CI](https://github.com/SoraClipse/Stellar-Reclaim/actions/runs/47846322555) — passed.
- [Read-only real Testnet scenario](https://github.com/SoraClipse/Stellar-Reclaim/actions/runs/47846322483) — passed.
- [Dedicated security scanning](https://github.com/SoraClipse/Stellar-Reclaim/actions/runs/47846322428) — passed.
- [Browser Playwright E2E](https://github.com/SoraClipse/Stellar-Reclaim/actions/runs/47846322571) — passed.

The repository also includes [recorded public Testnet evidence](docs/verification/evidence-2026-11-04.md) for a 10 XLM payment and 4 + 6 XLM returns. These demonstrate ledger matching independently of the browser wallet exercise. The deployed application, automated signed-flow tests and historical ledger evidence are separate verification results. A fresh manual recovery and refund on the hosted application has not yet been verified; external explorer/Horizon access was unsuccessful during the latest manual attempt. This is not a confirmed network-wide outage.

## The problem

Stellar enables fast, final payments, but mistakes such as an incorrect destination or amount can be difficult to resolve. A sender may have a transaction hash but no standardized way to communicate a recovery request, establish ownership, record recipient consent or prove a subsequent return. Wallets and payment applications must otherwise build these coordination tools independently.

## Our solution

Stellar Reclaim separates recovery coordination from settlement. A sender proves control of the originating account, references a finalized payment and signs a bounded request. The recipient can independently review, accept, decline or ignore it. If the recipient chooses to return funds using their own wallet, Reclaim verifies the separate finalized payment and records a receipt. Partial returns can be tracked without confusing consent with settlement.

## Why Stellar

- Uses Stellar's finalized transaction and operation records through Horizon.
- Uses Stellar G-addresses, Ed25519 and SEP-53 message signatures for account ownership and consent.
- Preserves exact seven-decimal stroop arithmetic and asset/issuer identity.
- Respects ledger finality and user custody; no privileged reversal mechanism or new token is required.
- Provides reusable protocol, wallet and developer components that could help wallets, payment applications, merchants and support teams build safer recovery experiences.

These are intended ecosystem benefits, not claims of existing partnerships or adoption.

## Capabilities and evidence

| Capability | Current implementation |
| --- | --- |
| Payment verification | Read-only Horizon normalization and exact classic payment matching |
| Recovery requests | Canonical signed requests, expiry, nonce and replay protection |
| Recipient consent | Authenticated private inbox and separately signed accept/decline decisions |
| Refund accounting | Verified existing return operations, partial/full accounting and durable receipts |
| Wallet workspace | React/TypeScript UI with Freighter/Varial and Cactus Link Testnet adapters |
| Backend | Versioned Testnet API, SQLite persistence, session and privacy controls |
| Operations | Rate limits, audit logging, job leases, backup and monitoring components |
| Developer tools | SDK, wallet components, offline verification CLI, examples and developer documentation |
| Deployment | Public Railway Testnet staging with TLS-edge gateway, protected loopback API and persistent SQLite; full wallet lifecycle verification remains pending |
| Quality | Unit, integration, conformance, load, adversarial and browser test suites |

Code-level implementation and hosted staging are distinct from a verified signed wallet recovery lifecycle or independent audit. See [feature status](docs/feature-status.md) and [current architecture](docs/architecture-current.md) for evidence boundaries.

## How recovery works

1. **Inspect:** the sender selects a finalized Testnet transaction and operation index; the ledger reader checks the payment details.
2. **Authenticate:** the wallet signs a domain-, network- and nonce-bound ownership challenge. The API issues a short-lived session.
3. **Request:** the sender signs a canonical recovery request for an amount no greater than the original payment.
4. **Consent:** the recipient authenticates separately and may sign an acceptance or decline. Acceptance does not transfer funds.
5. **Return:** if willing, the recipient makes a new payment using their own wallet outside Reclaim.
6. **Verify:** the API matches the finalized return operation against the original request, prevents duplicate crediting and records the verified amount and receipt.

## Architecture

```mermaid
flowchart TD
    W[User-owned Stellar wallet] -->|SEP-53 signatures| UI[React workspace]
    UI -->|Versioned API| API[Testnet recovery API]
    API --> AUTH[Authentication and consent]
    API --> DB[(SQLite requests and receipts)]
    API --> CORE[Protocol and refund matching]
    CORE -->|Read-only lookup| H[Stellar Testnet Horizon]
    API --> OPS[Rate limits and operator controls]
    W -. Separate voluntary payment .-> H
```

The browser never holds wallet seeds. The backend validates signatures and authoritative ledger evidence rather than trusting client claims. Optional reconciliation components observe existing operations; they do not autonomously execute payments. A production deployment would require a reviewed HTTPS gateway, operator controls and independent verification.

### Repository layout

| Directory | Responsibility |
| --- | --- |
| `apps/web` | Browser workspace, wallet adapters and recovery screens |
| `apps/api` | Authenticated API, persistence, refund verification and operations |
| `packages/protocol`, `packages/core` | Canonical messages, lifecycle and exact amount logic |
| `packages/ledger` | Stellar ledger reading and operation matching |
| `packages/auth`, `packages/wallet-sdk` | Authentication and wallet integration |
| `packages/developer-sdk`, `packages/wallet-components`, `packages/cli` | Reusable developer tools |
| `tests` | Conformance, load, adversarial, browser and Testnet verification |
| `deploy`, `scripts` | Deployment and reproducibility tooling |
| `docs` | Architecture, protocol, security and contributor documentation |

## Getting started

Requirements: Git, Node.js 22.16 or newer, Corepack and pnpm 9.15.9. For manual wallet exercises, use a supported wallet configured for **Stellar Testnet** only.

```sh
git clone https://github.com/SoraClipse/Stellar-Reclaim.git
cd Stellar-Reclaim
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm verify
```

Start the local API in one terminal:

```sh
RECLAIM_ORIGIN=http://127.0.0.1:4173 RECLAIM_DB_PATH=./reclaim-testnet.sqlite corepack pnpm api
```

Start the compiled web workspace in another terminal:

```sh
RECLAIM_DEV_API_TARGET=http://127.0.0.1:8787 corepack pnpm web:serve
```

Open http://127.0.0.1:4173. The loopback bridge is for local development only. See the [wallet walkthrough](docs/freighter-v2-workspace.md) for the two-account Testnet exercise. Never use Mainnet funds or commit wallet secrets or local databases.

## Testing and reproducible evidence

```sh
corepack pnpm verify
corepack pnpm security:adversarial
corepack pnpm security:scan-secrets
corepack pnpm audit --audit-level high
corepack pnpm exec playwright install --with-deps chromium
corepack pnpm browser:e2e
RECLAIM_TESTNET_SCENARIO_FILE=tests/fixtures/live-testnet-public.json corepack pnpm verify:testnet:scenario
```

The Playwright suite exercises the compiled UI with deterministic mock wallets. The public Testnet scenario checks recorded finalized operations for a 10 XLM payment and separate 4 + 6 XLM returns. It does **not** establish that a live signed recovery request and recipient consent occurred through a deployed Reclaim service.

- [Current GitHub Actions results](https://github.com/SoraClipse/Stellar-Reclaim/actions)
- [Public Testnet evidence](docs/verification/evidence-2026-11-04.md)
- [Quality and verification methodology](docs/verification/issues-81-84.md)
- [Signed wallet and staging proof runbook](docs/verification/issue-36-proof-runbook.md)

## Security and trust

Reclaim is non-custodial and Testnet-only. Its controls include signature verification, domain and network binding, nonce/expiry checks, exact amount arithmetic, recipient authorization, duplicate refund protection and private session handling. Ledger-provider trust, operational availability, wallet compatibility and independent review remain important limitations. Never publish private request metadata, bearer tokens or wallet secrets.

Read the [security policy](SECURITY.md), [threat model](docs/threat-model.md) and [security protocol](docs/security-protocol.md). Automated security tests are not an independent audit.

## Roadmap and open-source participation

Public HTTPS staging is deployed. The next milestones are a fully evidenced two-wallet Testnet lifecycle, independent provider verification, operational restore/monitoring drills, accessibility and wallet interoperability validation, and a documented Testnet release. Mainnet use is outside the current release scope.

Contributors can help improve wallet interoperability, accessibility, ledger verification, protocol conformance, SDK integration, documentation and operational reliability. Start with the [contribution guide](CONTRIBUTING.md), [developer contribution guide](docs/contributor-guide-v2.md) and [issues](https://github.com/SoraClipse/Stellar-Reclaim/issues). Propose scoped, reproducible improvements with tests and clear evidence.

## Further documentation

- [Product specification](docs/product-spec.md)
- [Engineering roadmap](docs/ROADMAP.md)
- [Secure API](docs/operations/secure-api.md)
- [Deployment](docs/operations/deployment.md)
- [Offline verification CLI](docs/offline-verification-cli.md)
- [Wallet SDK](docs/wallet-sdk.md)
- [Refund reconciliation](docs/operations/automatic-refunds.md)

## License

Apache-2.0 — see [LICENSE](LICENSE). Maintained by the SoraClipse open-source project. Independent of the Stellar Development Foundation and Drips; no official affiliation or program acceptance is implied.
