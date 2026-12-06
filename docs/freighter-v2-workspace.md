# Freighter/Varial Testnet wallet and v2 recovery workspace (Issue #33)

**Development integration, not released or certified.** This work replaces the disconnected request, recipient inbox, and recoveries screens with a Testnet wallet-powered client. The pinned `@stellar/varial-sdk@7.0.0` package is installed from the lockfile; its published bundled JavaScript is copied to `dist/web/vendor/varial.js` at build time. The wallet library is **not fetched from a runtime CDN**, and no unpinned wallet integration script is allowed. The existing pinned external React CDN import map is a separate **pre-existing production supply-chain caveat** requiring a reviewed local bundle before production.

The browser uses Freighter/Varial's actual `isConnected`, `requestAccess`, `getAddress`, `getNetwork`, and `signMessage(message,{address,networkPassphrase})` APIs. It expects the **base64** SEP-53 `signedMessage` and checks `signerAddress` against the exact connected account. The client locally re-verifies `Ed25519(SHA256("Stellar Signed Message:\n" || UTF8(message)))` using the Stellar G-address public key, and independently validates StrKey CRC16. Unsupported browsers fail closed. Wallet addresses, network labels and passphrases are checked before and after signing. The client does not use the transaction-signing endpoint or request any secret key.

## Local development

Use Node 22.16+, Corepack and an installed browser Freighter/Varial extension configured for **Testnet**. Two different funded Testnet accounts are necessary for the end-to-end manual exercise; Mainnet funds must never be used. The static browser and API are served with one browser-visible origin through a deliberately **opt-in loopback-only** proxy. Start each service in a separate terminal:

```sh
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm verify
# Terminal A:
RECLAIM_ORIGIN=http://127.0.0.1:4173 RECLAIM_DB_PATH=./reclaim-testnet.sqlite corepack pnpm api
# Terminal B:
RECLAIM_DEV_API_TARGET=http://127.0.0.1:8787 corepack pnpm web:serve
```

Open `http://127.0.0.1:4173`. The API remains bound to `127.0.0.1:8787`; its signed origin is **4173** (the URL the browser sees). Do not bypass this origin binding, expose the proxy publicly, or commit the SQLite database. The `RECLAIM_DEV_API_TARGET` variable is essential: without it, the web server refuses to proxy `/v2/*`. Deployed systems require a separately reviewed same-origin HTTPS reverse proxy, CORS/origin policy, CSP, locally bundled React, rate limiting and operational hardening.

## Sender to recipient to verified refund

1. In **Request recovery**, connect a Freighter/Varial extension configured for **TESTNET**. The browser requests `/v2/challenges`, compares the exact challenge and message against the connected wallet and Testnet passphrase, asks the wallet to sign via SEP-53, independently checks signature bytes and signer account, and exchanges the challenge for a short-lived in-memory bearer token via `/v2/auth`.
2. Paste a **finalized Testnet payment** transaction hash and zero-based operation index. The browser makes **read-only** requests to Testnet Horizon, checks the network passphrase and finalized transaction, rejects path/muxed or non-payment operations, verifies the connected sender and shows the recipient and amount. Review the actual recipient before continuing. For the v1 protocol, only direct classic payments are permitted.
3. Enter a return amount not exceeding the original payment. The client creates the exact canonical protocol v1 request (origin, Testnet, nonce, sender, recipient, asset, exact decimal amount, one-hour expiry), signs its SEP-53 bytes, and submits it with bearer authentication to **POST /v2/requests**. The server re-verifies the signature, authoritative ledger evidence and duplicate protection before saving. No payment is sent.
4. In the recipient's wallet, switch accounts or use a separate browser profile. Connect the recipient account and open **Inbox**. The browser lists only that account's authenticated summaries. Before accepting/declining, the user acknowledges the consent warning; the client re-queries the original Testnet operation, checks the destination, amount and asset, then signs the exact recipient consent bytes and posts **/v2/decisions**. Acceptance is **consent only**, never settlement or an automatic transfer.
5. If the recipient **voluntarily** sends a separate return payment with their normal wallet tools, copy the independently finalized **return transaction** hash. On **Recoveries**, the original sender or recipient can submit **POST /v2/refunds**, then inspect **GET /v2/receipts/:digest**. Only the API's finalized ledger-matching result can set `refundVerified: true`. Do **not** claim verification based on a consent acknowledgement or locally entered transaction ID.

## Security, cancellation and privacy

- The app never asks for a seed phrase, secret key, recovery phrase or transaction signing.
- Testnet account identities and the passphrase must match before and after each signed request. Wallet switches clear all private UI and abort active requests; no bearer token is written to local or session storage.
- Cancel discards in-flight work and ignores late wallet results. A wallet prompt already open in the extension may still need explicit rejection.
- Inboxes are empty before authentication; the React route is remounted and state discarded on navigation. Request hashes and private metadata are not narrated in pre-login announcements.
- Explicit user acknowledgements precede recipient decisions; server-side protection, nonce replay checks and external ledger verification are still authoritative.
- Horizon availability and independent provider diversity are **not guaranteed** by this browser; the backend currently has a single-provider development default unless a secondary provider is explicitly configured.
- The receipt page requires the digest and wallet authentication for this UX, even though the underlying API's redacted receipt endpoint is public.

## Automated and manual verification

`apps/web/tests/wallet-v2.test.mjs` uses generated Ed25519 keys and fake API/Horizon responses to test SEP-53 encoding, G-account decoding, wrong-account/wrong-network rejection, cancellation, request construction, challenge login, recipient consent and refund response validation.

Run:

```sh
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
```

**Mandatory release gate not yet passed in this contribution:** Run a real browser with installed Freighter/Varial on two funded **Testnet** accounts. Capture reproducible redacted evidence of the **actual extension** `getAddress/getNetwork/signMessage/signedMessage/signerAddress` responses, completed sender/recipient API requests, and a separately finalized real Testnet return transfer. Scrub all bearer tokens, signatures, full wallet addresses, seeds and identifying details from shared evidence. Verify keyboard-only use, NVDA/VoiceOver announcements, 360px responsive layout, network switching during wallet prompts, cancellation and failure states. Record transaction references privately for verification; do not present a mocked test as a production/live deployment. Validate the package build against GitHub Actions and review privacy/security before release.

**Issue #33 must not be closed as complete until these real-extension, browser E2E, finality and CI checks pass.** The UI and client code implement the Testnet integration, but the connected Freighter runtime cannot be operated inside the automated text-only contributor environment.
