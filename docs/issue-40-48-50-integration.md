# Public landing, SDK Testnet adapter and Cactus Link wallet

## Issue #40 — public landing

The development preview serves the standalone, responsive, accessible landing page at `/`. Its primary call to action leads to `/app`, the existing React Testnet workspace; `/request`, `/inbox` and `/recoveries` remain compatible. Public navigation uses standard anchors and keyboard-visible focus. No wallet secrets or private requests are loaded from the landing page.

## Issue #48 — official Stellar SDK

`@stellar/stellar-sdk` is pinned to **16.4.0** and resolved through the committed pnpm lockfile. A pinned pnpm override selects audited patched `axios@1.20.0` for the SDK's transitive HTTP dependency. `packages/ledger/src/stellar-sdk-adapter.ts` uses official `StrKey`, `Asset`, `Account`, `Operation`, `TransactionBuilder` and `Networks.TESTNET` to build **unsigned, time-bounded** Testnet payment XDR. It parses exact decimal stroops before constructing the operation. The adapter's read-only `payment(hash,index)` delegates to the existing hardened Horizon client, which checks the network passphrase, transaction success, operation count and exact payment values; it never signs or submits. Chain finality and independent provider quorum are separate integration responsibilities. Supply a fresh current sequence number from a trusted source; a stale sequence or incorrect fee will produce a transaction the network rejects. A wallet must present full payment details and explicitly authorize every transfer.

## Issue #50 — second wallet capability adapter

`apps/web/src/cactus-link-client.ts` implements the published **Cactus Link** `window.stellar` API using `getAddress`, `getNetwork` and `signMessage`, with an injectable provider for test isolation. The shared `BrowserSigningWallet` port is used by the existing secure v2 API and workspace. Each signature is bound to the same classic G-account and correct Testnet passphrase before and after signing, independently checked against SEP-53 in WebCrypto. Missing capabilities, wrong networks, switched accounts, missing signer attribution and forged signatures fail closed. No seed phrases, transaction-sending methods or implicit wallet approval are used.

Cactus Link's documented provider shape is at https://linkdoc.mycactus.com/en/stellar/methods.html. **Synthetic conformance tests are not proof of a successful real wallet-extension transaction or signed live v2 recovery.** Hardware/extension-driven Testnet smoke verification, staging deployment and audits must be separately recorded before production assertions.

## Verification

```sh
bash scripts/verify.sh
corepack pnpm audit --audit-level high
```

Test targets: `apps/web/tests/landing.test.mjs`, `apps/web/tests/cactus-link.test.mjs`, `packages/ledger/test/stellar-sdk-adapter.test.mjs`. All tests use local fixtures; they do not spend funds or contact the ledger.
