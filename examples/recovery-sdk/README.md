# Stellar Reclaim SDK v1 — isolated quickstart

Run with Node.js 22.16+ (no network, wallet extension, server, key files or funded account):

```sh
node --experimental-strip-types examples/recovery-sdk/mock-demo.mjs
```

The code generates a disposable Ed25519 key **in memory** and supplies a mock SEP-53-compatible signMessage callback to `createWalletSdk`. A fake transport returns the testnet challenge, session, inbox summary and recipient-decision acknowledgement; the SDK enforces the real domain-bound message, v1 protocol version and response validation. The demonstration explicitly reports `mocked:true` and `refundVerified:false`. It does not submit Stellar transfers, verify ledger provenance or provide a recoverability guarantee.

Use `node --experimental-strip-types --test examples/recovery-sdk/*.test.mjs` for reproducible tests. In real Testnet use, replace the fake transport with the authenticated private API and provide an explicit signer callback from a user's wallet extension—never read or handle a seed phrase. Inspect the original transaction and signed request independently before presenting a decision. The SDK protects request authentication, not restitution.
