# Recovery feature modules — Issues #56–#60

The modules in this branch are **isolated Testnet-first ports**. They do not add public API endpoints or claim live network verification. A caller must independently authenticate wallet/session actors and corroborate finalized ledger transactions before invoking privileged ports. No wallet secrets or transfers are handled.

## #56 Partial refunds

`PartialRefundCommands(db).status(digest)` reports exact integer stroops remaining from the existing verified refund ledger. `applyVerified({digest,refund,at,verification})` requires an explicitly corroborated verification envelope and wraps remaining-balance checks, uniqueness and persistence in a SQLite `BEGIN IMMEDIATE` transaction. This is an isolated internal command, **not** a claim that a caller-supplied `corroborated: true` can be trusted on an exposed endpoint. The existing verified reconciliation worker must be the caller. Never synthesize that envelope from untrusted request JSON.

## #57 Voluntary repayment proposals

`RepaymentProposalService(db,{origin,now,verify})` offers `propose({actor,proposal,signature})` and `acknowledge({actor,ack,signature})`. Payloads use network and domain-bound SEP-53 signing bytes, strict nonces, expiry, exact stroops and a maximum of 24 scheduled installments. Both signatures and the underlying request expiry are checked again before atomic persistence, so delayed asynchronous signature verification cannot revive expired proposals. The recipient signs the repayment proposal; the sender separately signs acknowledgement. Signatures are verified before storing, and replay protection and acceptance are durable. The service **does not debit anyone, initiate payments, or create an enforceable debt**. Any financial transfer must be independently initiated by a wallet.

## #58 Opt-in notification preferences

`OptInNotificationPreferences(db,{network,now})` supports authenticated preference changes, selectively queued event kinds, deduplication and `deliverMock` with redacted templates. Delivery is **mock-only**; no SMS, email or push provider is configured. Never pass a fabricated `actor` from a client as session identity. Existing notification subscriptions continue to work unchanged.

## #59 Shareable request links

`ScopedRequestLinks(db,{origin,now})` generates cryptographically random, non-enumerable 256-bit link tokens; the database holds only SHA-256 token hashes. Create and revoke are authorized to the request's sender. Resolve requires an independently authenticated, specifically scoped participant and returns only a digest; no request content is sent to unauthenticated link visitors. The token cannot outlive its underlying recovery request; request expiry is checked again at resolution. Expiry and revocation fail closed with indistinguishable `not_found` responses. Callers should rate-limit URL lookups and avoid leaking tokens in logs/referrers.

## #60 Expiration and cancellation

`RecoveryLifecycleCommands(db,{now})` persists a new atomic lifecycle and audit ledger with compare-and-swap version fences. Sender/recipient may cancel pending requests. System expiry is limited to eligible requests after deadline; settlement requires a trusted, verified-settlement caller and network/operation identity. Declined, cancelled, expired and refunded states are terminal. The lifecycle is an independent command module, **not** a replacement for the existing recovery state machine or on-chain ledger indexer. Reconciliation must coordinate this state to avoid split-brain financial state.

## Validation

The focused tests are `apps/api/test/*-feature.test.mjs`; the repository's `pnpm test` glob runs them automatically. Full validation: `bash scripts/verify.sh` (frozen lockfile, lint, TypeScript, test suite, build, clean diff). GitHub Actions on `feat/issues-56-60-*` runs the same checks and dependency audit.

**Security boundaries:** Testnet only; non-custodial; no reversal guarantee; no claim of live two-wallet evidence. Integrators must enforce actor authentication, proper signed verification and trusted settlement provenance when wiring these isolated ports into an externally exposed application.
