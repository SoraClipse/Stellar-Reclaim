# Private recipient opt-in notifications (Issue #23)

**Development-only, Testnet-only, no external notification provider.** This feature adds a durable, recipient-controlled **in-app polling queue**, not email, SMS, push delivery, or a production notification service. It does not infer personal identity from a Stellar address.

## Recipient authentication and explicit consent

Recipients first obtain an authenticated bearer token using the existing `POST /v2/challenges` and `POST /v2/auth` wallet flow. They then create a fresh `SubscriptionProof` and have their classic G-account wallet sign the exact bytes returned by `subscriptionSigningBytes(proof)` with **SEP-53**, not raw Ed25519. No private key or seed phrase is accepted. Valid payload:

```json
{
  "proof": {
    "version": 1,
    "domain": "http://127.0.0.1:8787",
    "network": "testnet",
    "account": "<recipient classic Stellar G address>",
    "action": "subscribe",
    "nonce": "<64 lowercase hex chars>",
    "issuedAt": 1800000000,
    "expiresAt": 1800000180
  },
  "signature": "<SEP-53 base64 or hex signature over subscriptionSigningBytes(proof)>"
}
```

Use `action:"unsubscribe"` and a **new nonce and signature** to opt out. The signed bytes have a fixed domain-separation prefix `stellar-reclaim.notification-subscription.v1`, the pinned Stellar network passphrase, and canonical JSON fields. The service enforces session-account equality, domain and network equality, a maximum 180-second proof lifetime, proof expiration and durable nonce uniqueness. M-address signers and contract accounts are unsupported.

## Authenticated API (all paths below require a bearer token)

| Method | Path | Result |
| --- | --- | --- |
| POST | `/v2/notifications/subscription` | Verify signed opt-in or opt-out; return `{subscribed:boolean}` |
| GET | `/v2/notifications/subscription` | Return only `{subscribed:boolean}` for the current authenticated recipient |
| GET | `/v2/notifications` | Claim up to 10 due in-app notices for the authenticated recipient |
| POST | `/v2/notifications/ack` | Acknowledge a claimed notice using `{id,receiptToken}` |

The recipient's `GET /v2/notifications` response is `{notifications:[{id,kind:"recovery_request",createdAt,receiptToken}]}`. **It never includes a wallet address, sender, recipient, transaction hash, request digest, amount, contact name, email address, or proof signature.** `id` and `receiptToken` are independently random 32-byte hex strings, unrelated to wallet addresses or transaction IDs. Clients must use the separately authenticated inbox to inspect actual requests. An inbox record is not evidence that a refund occurred.

## Delivery lifecycle

When a valid, signed recovery request has been saved after ledger verification, `NotificationSubscriptions.enqueue` writes an event **only if the actual recipient had previously opted in**. No historical notifications are backfilled. Each `(network,recipient,requestDigest)` is unique in SQLite; repeated creation attempts do not create duplicates. The outbound event is not sent to third-party transports and is only made available to the authenticated recipient who actively polls.

Polling atomically claims up to ten due messages and generates one-time acknowledgement tokens. Unacknowledged messages are retried after 60 seconds and 240 seconds, with a strict cap of **three total claims**. Acknowledgements use an exact hashed receipt-token match, the current authenticated account and an outstanding unacknowledged event. Old tokens cannot acknowledge retried notices. Acknowledged messages are never emitted again. Unsubscribe atomically sets `enabled=0` and deletes all queued messages and outstanding tokens. Resubscribing does not revive deleted notices; new events can be received thereafter. Subscriptions, nonce history and delivery state survive SQLite process restarts.

## Security and deployment limitations

- No automatic messages, unsolicited contact, public wallet-to-identity mapping, or off-chain contact collection.
- Never send the signed proof, wallet address or event lookup key to an external provider; even an opaque event can be sensitive if correlated with other logs.
- Request creation and notification enqueue are **separate durable transactions**. An unexpected failure between these transactions may omit the notice; it does not invalidate the underlying verified recovery request. Notifications are **best-effort**, not reliable financial settlement confirmation.
- Single-instance in-memory API rate limits and the local SQLite database are not a production queue. Multi-instance deployments require coordinated abuse protection, observability, retention policies, migrations, credential handling and independent security review.
- Notifications are not proof of ledger finality or recipient consent to return funds, and they do not reverse Stellar payments.

## Testing

```sh
corepack pnpm install --frozen-lockfile
node --experimental-strip-types --test apps/api/test/subscriptions.test.mjs
corepack pnpm verify
```

Coverage includes forged proofs, mismatched session, replay, expiration, cross-network and cross-domain inputs, unsubscribe, resend deduplication, 3-attempt retry cap, redacted payloads, cross-user access, and SQLite reopen. Tests use generated local Ed25519 keys and synthetic ledger records; they are not evidence of production delivery or live network transactions.
