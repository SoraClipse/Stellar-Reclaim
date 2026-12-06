# Issue #36 — independently verifiable Testnet recovery evidence

**Status: INCOMPLETE — do not mark this P0 issue closed or claim a real, deployed end-to-end flow yet.** Offline tests validate the verifier, but they do not establish that any wallet consent or payment took place on Stellar. This document deliberately separates independently checked live operations, signed authorization, API delivery, screenshots and a deployed revision.

## What an acceptable proof bundle requires

A real Testnet sender and recipient (two separately controlled wallets) must voluntarily do the following using their own wallets. Neither the application nor its maintainers can reverse or force a Stellar payment.

1. Send one real Testnet *classic payment* from account A to B. Record the successful transaction hash, operation index, exact XLM or credit asset **and issuer**, ledger height and source/destination.
2. On the **exact staging revision being evaluated**, use the real sender wallet to SEP-53-sign `requestSigningBytes(request)`. Store the canonical request and signature in a local JSON manifest; the request must correctly identify the original payment. Record the server API response with the real saved digest. Never commit the wallet seed, recovery phrase, access token or session.
3. Have the real recipient independently inspect and **SEP-53-sign** the `decisionSigningBytes({domain, network:'testnet',digest,decision:'accept',nonce})` bytes. Submit that decision to the actual staging `/v2/decisions` API. Preserve an appropriately redacted response showing explicit acceptance before any refund credit is asserted. A signature in a file alone does not prove API submission.
4. The recipient independently sends a smaller, **separate** real Testnet classic payment back to the sender, then sends the remaining amount in a second successful transaction. Retain both transaction hashes, operation indexes, ledger heights and actual payment operation records. For example, a 10 XLM request may have 4 XLM and 6 XLM reverse transfers; those numbers are examples, not evidence.
5. Invoke the staging `/v2/refunds` proof API for both transfers, obtain the actual receipt with exact refunded stroops, and capture the final verified receipt. Redact account identifiers where they need not be publicly published; remember public Stellar transactions always reveal public account details.
6. Verify the **same three operations** against two independently administered Testnet Horizon providers. Confirm the separate provider is not an alias, CDN or reverse proxy to the first. Then capture a time-stamped passing verifier run, the exact **40-character deployed source revision**, and public transaction explorer URLs. Include redacted screenshots from the **actual** staging request, recipient acceptance, partial and final receipts, plus wallet confirmations.

Without **every** relevant piece, explicitly report the relevant acceptance criterion as outstanding. Do not invent ledger data, screenshot evidence or signatures. In particular, a successful simulated integration test is not a live Testnet proof.

## Read-only signed manifest

Create a local JSON file (not a repository file) with this structure using the **real** response data and independently signed bytes. The placeholder strings below must be replaced; this is **not** a valid or passing manifest.

```json
{
  "network": "testnet",
  "sourceCommit": "YOUR_DEPLOYED_SOURCE_COMMIT_SHA40",
  "stagingRevision": "SAME_ACTUALLY_DEPLOYED_COMMIT_SHA40",
  "request": {
    "version": 1,
    "domain": "YOUR_ACTUAL_STAGING_API_ORIGIN",
    "network": "testnet",
    "transactionHash": "ORIGINAL_TX_SHA64",
    "operationIndex": 0,
    "originalSender": "SENDER_STELLAR_G_ACCOUNT",
    "recipient": "RECIPIENT_STELLAR_G_ACCOUNT",
    "asset": {"type": "native"},
    "originalAmount": "10",
    "requestedAmount": "10",
    "returnDestination": "SENDER_STELLAR_G_ACCOUNT",
    "nonce": "RANDOM_HEX64",
    "issuedAt": 0,
    "expiresAt": 0
  },
  "requestSignature": "ACTUAL_SENDER_SEP53_SIGNATURE_BASE64",
  "decision": {
    "digest": "REAL_SAVED_REQUEST_DIGEST_HEX64",
    "decision": "accept",
    "nonce": "DIFFERENT_RANDOM_HEX64"
  },
  "decisionSignature": "ACTUAL_RECIPIENT_SEP53_SIGNATURE_BASE64",
  "transactions": {
    "original": {"hash": "ORIGINAL_TX_SHA64", "operationIndex": 0},
    "partial": {"hash": "PARTIAL_TX_SHA64", "operationIndex": 0},
    "final": {"hash": "FINAL_TX_SHA64", "operationIndex": 0}
  }
}
```

For an issued asset, use `{"type":"credit","code":"...","issuer":"G..."}` with the real exact issuer. Never substitute an incorrect issuer to make a test pass. The signing preimage includes the network passphrase and API origin and must match exactly the staging request.

## Verify with no wallet secrets

Install the project normally, then provide an **independently administered** provider origin and the actual manifest:

```sh
corepack enable
corepack pnpm install --frozen-lockfile
export RECLAIM_EVIDENCE_FILE=/secure/local/public-signatures-only.json
export RECLAIM_SECONDARY_HORIZON_ORIGIN=https://independent-horizon.example.org
export RECLAIM_INDEPENDENCE_ATTESTED=yes
corepack pnpm verify:testnet:proof
```

The second URL is a **placeholder**. The program performs only bounded read-only Horizon requests, verifies both actual SEP-53 signatures, decodes all three transactions, compares provider evidence including ledger heights and operations, checks exact original/return direction and issuer, and verifies partial + final stroop sums. It outputs a sanitized JSON report with public links, heights, amounts, source commit, digest and verification status, **but no signatures or account identifiers**.

The workflow `.github/workflows/verify-testnet-evidence.yml` offers a manual `workflow_dispatch` interface for the same proof once the workflow is available on GitHub's default branch. It accepts only **public signatures**, encoded as Base64 JSON, an independent Horizon URL and an explicit separate-provider attestation. Do not upload seed phrases; GitHub workflow inputs and logs may be visible to collaborators. A missing or invalid bundle fails—**no skipped-live-test green pass**.

For offline negative-path regression checks (fake sources, throwaway keys **only**):

```sh
node --experimental-strip-types --test tests/e2e/verify-evidence.test.mjs
```

Those tests cover unauthorized signed acceptance, forged sender requests, wrong networks, wrong asset issuers/destinations, duplicate operation identifiers, amounts, unavailable operations and provider disagreement. These are **simulations** and are not counted as independent Testnet evidence.

## Evidence report and traceability

Record: UTC timestamp, exact GitHub Actions run URL, source commit, deployed staging revision, three read-only Horizon links and ledger heights, signed request digest, redacted sender/recipient confirmations, actual staging API request/accept/partial/final receipts, redacted original screenshots, the two independent provider identities and operator confirmation. Retain the full raw **public** Horizon operation JSON privately if necessary for later audit. Redact session tokens, sensitive notes, wallet identities and any secret material.

The verifier intentionally returns `actualDeployedApiVerified: false` because it cannot inspect private staging deployment logs or verify that a request/acceptance was submitted to the deployed API. That gate requires separate operator-supplied redacted API evidence and reviewer verification.

**Current conclusion:** A passing CI test suite or independently checked transaction alone cannot close Issue #36. Treat any missing end-to-end wallet/API/screenshot evidence as a hard outstanding requirement.
