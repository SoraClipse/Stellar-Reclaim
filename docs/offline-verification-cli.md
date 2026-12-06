# Offline recovery request and receipt verification (Issue #21)

This CLI checks existing signer-supplied evidence without accepting private keys, calling Horizon, broadcasting transactions or claiming actual settlement.

## Run

Use Node.js 22.16.0 or newer:

```sh
node --experimental-strip-types packages/cli/src/run.mjs --input ./proof.json --network testnet --domain https://reclaim.example --json
```

Remove `--json` for human-readable output. Supply `--now UNIX_SECONDS` for deterministic evaluation; otherwise the CLI reads the local system clock. `--help` prints usage. `--network` and `--domain` are required. Input file maximum size: 64 KiB. Each request and receipt attestation is limited to 2048 bytes.

## Proof envelope

Input JSON requires `request` and `signature`; optional `receipts` is a list of at most 20 recipient-signed attestations:

```json
{
  "request": {"version":1,"domain":"https://reclaim.example","network":"testnet","transactionHash":"<64 lowercase hex>","operationIndex":0,"originalSender":"<classic G account>","recipient":"<classic G account>","asset":{"type":"native"},"originalAmount":"1","requestedAmount":"1","returnDestination":"<classic G account>","nonce":"<64 lowercase hex>","issuedAt":1800000000,"expiresAt":1800000300},
  "signature": "<original sender Ed25519 signature, canonical base64>",
  "receipts": [{
    "attestation": {"version":1,"domain":"https://reclaim.example","network":"testnet","requestDigest":"<SHA-256 request digest>","transactionHash":"<different 64 lowercase hex>","operationIndex":0,"sender":"<recipient G account>","destination":"<returnDestination>","asset":{"type":"native"},"amount":"1","observedAt":1800000050},
    "signature": "<recipient Ed25519 signature over receiptSigningBytes(attestation)>"
  }]
}
```

All placeholders must be replaced with valid signed values. The request signature covers the existing `requestSigningBytes(request)` protocol bytes (raw Ed25519, **not SEP-53**). The optional receipt attestation signature is from the classic G-key of the recipient and covers UTF-8 bytes of:

```text
stellar-reclaim.receipt-attestation.v1\n<network passphrase>\n<canonical attestation JSON>
```

Call `receiptSigningBytes(attestation)` in `packages/cli/src/index.ts` to generate the exact signature preimage. The implementation verifies canonical field sets, original sender signature, recipient receipt signature, domain/network, request TTL, exact decimal stroops, receipt linkage, unique operation references, and a total attested amount no greater than the requested amount. M-key signers are not supported: a G account signature does not establish muxed subaccount ownership.

## Output and exit codes

Success: `ok:true`, `requestDigest`, `requestSignatureValid:true`, `receiptAttestationsVerified`, `attestedAmountStroops` and **always** `ledgerFinalityVerified:false` and `refundSettled:false`, with an explicit human-readable disclaimer. JSON errors: `{ "ok":false, "code":"...", "message":"..." }`.

| Exit | Meaning |
| --- | --- |
| 0 | Offline evidence verifies |
| 2 | Invalid arguments, unparseable JSON or noncanonical input |
| 3 | Invalid request or receipt signature |
| 4 | Request expired or not yet valid |
| 5 | Domain or network mismatch |
| 6 | Unsupported signer (including muxed sender) |
| 7 | Receipt does not match request or duplicate/overclaimed operation |

Run regression, golden vector and malformed-input tests with:

```sh
node --experimental-strip-types --test packages/cli/test/*.test.mjs
```

## Security limits

The receipt is a **recipient-signed assertion only**, never chain settlement evidence. Its timestamp, transaction hash and amount are supplied by the signer, not verified against an immutable ledger. The CLI must not credit funds or declare a refund confirmed; even a valid signature does not establish the sender's legal ownership or recipient consent. A production settlement flow requires independently checked finalized transactions, correct matching asset/operation, unique persistent reconciliation, and Horizon-provider trust controls. This CLI is offline only, cannot compel a return, and does not prove deployment or live testnet/mainnet compatibility. Test keys in `packages/cli/test/fixtures.mjs` are public deterministic fixtures; never fund those accounts.
