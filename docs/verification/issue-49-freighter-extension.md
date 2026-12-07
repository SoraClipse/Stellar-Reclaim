# Issue #49 — Freighter real extension verification checklist

Adapter implementation: `apps/web/src/freighter-client.ts`. Synthetic tests: `apps/web/tests/wallet-v2.test.mjs` and `apps/web/tests/v2-contract-regression.test.mjs`. This integration is explicitly Testnet-only, non-custodial and never signs or submits a transaction.

## Manual procedure — requires an installed real extension

1. Install a genuine, unmodified official Freighter extension in a dedicated browser profile. **Never supply or record a seed phrase in this repository or test report.** Set the extension to **Stellar Testnet** and use a test-only, non-sensitive G-account.
2. Launch the local web/API stack following `docs/freighter-v2-workspace.md`. Open `/app` then `/request`, and click **Connect Freighter / Varial wallet**.
3. Verify actual extension `isConnected`, `requestAccess`, `getAddress`, `getNetwork` (literal `TESTNET`, exact Testnet network passphrase) and real signed `signMessage` results with `signedMessage` and matching `signerAddress`. Verify the signature locally with `verifyWalletSignature`. **Redact signatures, full addresses and bearer tokens from public evidence.**
4. Switch network to PUBLIC and verify refusal before signature; switch the account and verify connection/session invalidation. Decline the permission/signing prompt, then cancel the UI while the extension is open and ensure no discarded response changes the UI.
5. Exercise the authenticated challenge/consent in the local API with independent Testnet wallet accounts. Verify no transfer takes place on consent. A completed refund must be a separate voluntary transaction and independently checked on-ledger.
6. Attach extension/browser versions, UTC time, exact source SHA, redacted screenshots and reproducible negative outcomes. Explicitly indicate **PASS**, **FAIL** or **NOT RUN** for each step.

## Current status

**NOT RUN against a real installed Freighter extension.** Generated-key Ed25519 fixture tests prove only protocol and API-shape compatibility. Real-extension sign-in evidence is needed before Issue #49 may truthfully be closed.
