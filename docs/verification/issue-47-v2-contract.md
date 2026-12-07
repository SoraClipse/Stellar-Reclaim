# Issue #47 — V2 secure API client integration

The existing `apps/web/src/reclaim-v2-client.ts` covers the complete Testnet-oriented challenge/auth/request/inbox/decision/refund/receipt API. This contribution preserves its public interface and tightens origin validation, session lifetime handling, abort checks, API status-only redacted errors, JSON response validation and inbox input type guards.

- `authenticate`: verifies an exact domain/network/account-bound challenge, SEP-53 signing and 15-minute-or-shorter in-memory session, rejects expired or cross-network responses and clears tokens on denied auth.
- `request`: sends only a canonical signed request after validating original sender/payment and exact decimals; signing is never a transfer.
- `inbox`: authenticates first, returns bounded recipient summaries, rejects malformed or duplicated metadata.
- `decide`: verifies that the recipient has the correct direct Testnet payment before independently signed consent (not settlement).
- `refund`: submits only a reference to an already-finalized voluntary return transfer. Does not sign/send funds.
- `receipt`: queries the server's ledger-derived redacted receipt, not a locally asserted status.

Contracts and security tests are in `apps/web/tests/wallet-v2.test.mjs`, `apps/web/tests/v2-contract-regression.test.mjs` and `apps/web/tests/v2-api-security-fuzz.test.mjs`. All simulated transport responses are **fixtures**, not evidence of a real deployed API. See `docs/operations/secure-api.md` for the precise server-side contract.

## Local checks

```sh
bash scripts/verify.sh
corepack pnpm audit --audit-level high
```
