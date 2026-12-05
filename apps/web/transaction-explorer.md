# Transaction explorer (V2-04)

The standalone picker is exported by `apps/web/src/transaction-explorer.ts`.
Mount it with a caller-owned element, a Testnet transaction port and a selection
callback. Call the returned cleanup function when unmounting. The port supplies
normalized transaction hashes, original zero-based operation indexes, exact
decimal strings and assets, plus an opaque next-page cursor. The caller must
verify ledger provenance, network and account ownership; issuer format checks
here are not full StrKey checksum verification. The fixture port is synthetic.

Only successful classic payments with valid positive int64 stroop amounts are
selectable. Path payments and other operations are disabled pending separate
recovery support. Pagination clears the previous selection; stale requests
are ignored. The picker does not sign, submit or reverse transactions.
No shared route or wallet integration is changed by this issue.

Run `corepack pnpm verify` for repository validation. Focused tests:
`node --experimental-strip-types --test apps/web/tests/transaction-explorer.test.mjs`.
