# React workspace (issue #41)

This is a **Testnet-first, development-only** React 19 + TypeScript UI foundation.
The previous inline-script HTML prototype is no longer a served web entry point.
The new frontend is deliberately separate from the authenticated API and does
not connect a wallet, create requests, approve refunds, or claim live verification.

## Run locally

Use Node.js >=22.16 and the repository's pinned pnpm toolchain:

```sh
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm web:build
corepack pnpm web:serve
```

Open <http://127.0.0.1:4173>. Refresh or direct navigation works on `/`,
`/request`, `/inbox`, `/recoveries`, and `/recoveries/:uuid`. Other routes
render a not-found view. `web:serve` is a loopback-only static preview; it
must not be deployed as an authenticated API server. All `/v1/*` requests are
rejected, not proxied to a backend. The backend runs separately via `pnpm api`.

## Dependency and security caveat

The source is compiled locally by the repository's existing TypeScript 5.8.3
compiler. For this initial independent workspace, the import map loads
**version-pinned React and ReactDOM from esm.sh** at browser runtime; it needs
an internet connection and trusts that third-party delivery path. This is
**not an approved production supply-chain model**. A later reviewed bundler
and lockfile migration should move those dependencies into the workspace,
add subresource/dependency verification, and establish an appropriate CSP
before production deployment. The lightweight local TypeScript declarations
cover only APIs used here; they are not a substitute for official React types.

## Verify

```sh
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
```

The web-specific `apps/web/tests/pages.test.mjs` checks route resolution,
entry-point wiring, safety notices, and absence of the legacy signing UI.
A successful build is not evidence of live wallet, API or Testnet integration.
