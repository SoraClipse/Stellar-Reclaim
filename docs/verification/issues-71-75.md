# Issues #71–75 — contribution verification

All functionality is Testnet-first, non-custodial and uses explicit SEP-53 wallet consent. No refund or transaction is ever submitted automatically.

## #71 Abuse controls
`AbusePolicy` stores recipient-specific blocks and private reports. Reporting records a **subjective report**, not an allegation, verdict or automated punishment. The authenticated recipient exclusively controls blocks. Exclude blocked senders from recipient inbox and recipient notifications; never suppress immutable ledger evidence.

## #72 Privacy
`PrivacyControls` deletes account-owned presentation data without deleting signed request or settlement rows. Authenticated callers must derive `actor` from the session, never JSON. Audit and settlement evidence are preserved. A recipient may hide history presentation, but that is not legal erasure of on-chain data.

## #73 API contract
`schemas/openapi-v2.json` documents implemented routes, auth model, examples, and common errors. The Node contract test parses and validates methods, paths and response types against current `secure-service.mjs`.

## #74 Developer SDK
`packages/developer-sdk` includes canonical request and consent signing helpers and a typed, account/network bound wallet transport. Reproducible package build is `corepack pnpm --filter @stellar-reclaim/developer-sdk build`. No private signing key is requested or stored.

## #75 Wallet component model
`packages/wallet-components` contains reusable adapter types, explicit connect/refresh operations and invalidation on network/account change. It is a reusable headless UI state package for React or other frontends, not a deployed wallet extension or transfer mechanism.

## Checks
```bash
bash scripts/verify.sh
corepack pnpm --filter @stellar-reclaim/developer-sdk build
corepack pnpm audit --audit-level high
```
Fixture tests are not live network evidence. A user-facing wallet permission prompt and full production integration remain operator/browser responsibilities.
