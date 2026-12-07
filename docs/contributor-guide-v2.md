# Contributor guide v2 — Issue #88

Stellar Reclaim is a **voluntary, non-custodial, Testnet-first** coordination project. It cannot reverse an on-chain transfer, take custody of user wallet secrets, or guarantee reimbursement.

## Workspace map

See [current architecture](architecture-current.md) and [feature status](feature-status.md). The principal packages are `packages/core`, `packages/protocol`, `packages/auth`, `packages/ledger`, `packages/wallet-sdk`, `apps/api`, and `apps/web`. The API's local secure handler is separate from the opt-in TLS-proxy operations runtime, and the new Docker packaging targets that operations runtime only.

## Reproduce from a clean checkout

Use Node.js 22.16.0 or newer with Corepack/pnpm 9.15.9. A complete clean clone/checkout should run:

```sh
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
corepack pnpm audit --audit-level high
git diff --check
```

Or run `bash scripts/verify.sh`. The frozen lockfile must remain unchanged without an explicit dependency update. Use no user seed phrase, production credentials or live wallet transaction in CI.

## Safe local API

```sh
export RECLAIM_ORIGIN=http://127.0.0.1:8787
export RECLAIM_DB_PATH=./reclaim-testnet.sqlite
corepack pnpm api
```

The development handler binds to loopback only and supports Testnet. Its local data file is excluded from Git. The HTTPS public staging recipe in `docs/operations/issues-85-86-staging.md` is **not** a ready-to-launch internet-facing product: it requires real operator-owned DNS, TLS, persistent private storage, external secrets, and a separate deployment approval.

## Branches, tests and PR submission

Fork upstream; branch from the current upstream `main` SHA; work in the narrowest relevant files. Write deterministic tests covering success, invalid input, replay, failures and rollback, and explain all unsupported or unverified conditions. PRs should report real executed test counts, explicit GitHub Actions URLs, and the upstream merge base with no unreviewed conflict. Do not invent availability or reachability evidence. `Closes #N` is permitted only when all issue acceptance criteria are actually complete; otherwise state outstanding evidence without misrepresenting closure.

For release changes, run the **dry-run only** verification in `docs/operations/versioned-release.md`. Never automatically publish a release or push a tag from a PR. For vulnerabilities follow `SECURITY.md`; never publish a secret, wallet address/personal note or unsafe real transaction trace in an issue.
