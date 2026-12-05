# Recovery request composer (#44)

The isolated frontend module extends the existing v1 canonical request protocol
and is intended for the authenticated v2 request endpoint. It is not a live wallet
integration. Supply a pinned Testnet payment lookup, a wallet SEP-53 signing
adapter and an authenticated submit adapter for POST /v2/requests with
{request, signature}. The API must independently verify the ledger, signature,
session and durable uniqueness; local duplicate detection is only a convenience.

Call preview with the connected account, lowercase transaction hash, zero-based
operation index, requested decimal amount and Unix expiry in seconds. Render
the returned request with renderRecoveryPreview. Only after explicit review call
confirm with the currently connected account. Discard the composer and its
preview on wallet disconnect or switch; the adapter must reject signing or
submission if the wallet/session changes. Use a cryptographically random
32-byte nonce encoded as lowercase hex and a trustworthy current clock.

The return destination is restricted to the original sender. Only direct
Testnet payments from classic accounts are supported. No transfer is submitted
and no reversal is guaranteed. API conflicts must be surfaced to the user;
never interpret a request receipt as a verified refund.

Run the focused tests with:
`node --experimental-strip-types --test apps/web/tests/recovery-composer.test.mjs`.

Run repository verification with `bash scripts/verify.sh`. Fixture tests are
not evidence of live Testnet execution.
