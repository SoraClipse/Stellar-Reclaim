# Current baseline architecture (Issue #88)

**Snapshot:** 2026-12-07, upstream base `ebad59a2e69c92d0e60003c40f89b3c20c61a2dc`. This is a code architecture diagram, not independent verification of a running production service.

```text
User-owned wallet (Freighter / Cactus Link Testnet adapters)
            |
  Browser React workspace (apps/web)
            |
  Versioned API client (apps/web/src/reclaim-v2-client.ts)
            |  signed SEP-53 challenge / explicit recipient consent
            v
  TLS reverse proxy (deploy/Caddyfile.example — sample only)
            |  trusted private loopback, secret and forwarded HTTPS headers
            v
  Operations API (apps/api/src/operations-server.mjs)
       |  secure-service.mjs: auth, consent, request + refund checks
       |  distributed-limiter.mjs: persistent local rate limits
       |  signed request / local receipt state (SQLite WAL)
       v
  Testnet Horizon read-only lookup (packages/ledger)
       |  independent provider comparison is opt-in, not default
       v
  Verified existing Testnet refund operation → durable receipt
```

A mistake **cannot** be undone at the ledger level. An original sender may submit a signed request; the intended recipient may accept or decline. A refund is a **new voluntary payment signed by its actual owner**, never by this service. Receipt verification must match a finalized Testnet payment and exact asset/destination/amount.

## Engineering workspace

| Area | Primary code | Ownership and guarantees |
| --- | --- | --- |
| Recovery protocol | `packages/protocol`, `packages/core` | Typed canonical messages, exact amount arithmetic, state machine |
| Ledger read and matching | `packages/ledger` | Read-only Testnet Horizon normalization, operation matching |
| Auth and wallet adapter | `packages/auth`, `packages/wallet-sdk` | SEP-53 signatures; no wallet seed custody |
| Browser UI | `apps/web` | Landing, wallet workspace, recipient inbox; extension integrations have environment-specific limits |
| Testnet API | `apps/api/src/secure-service.mjs` | Hashed sessions, durable requests, explicit consent, pre-existing refund verification |
| Operator gateway | `apps/api/src/operations-server.mjs` | Trusted TLS proxy identity, loopback binding, persistent rate limits |
| Worker and reconciliation components | `apps/api/src/reconciliation-*.mjs` | Opt-in read-only observations and controlled job leases, **not** fully deployed autonomous refund execution |
| Container staging | `deploy/Dockerfile.api`, `deploy/compose.yaml` | Nonroot and private persistent mount; actual Docker + HTTPS staging is operator-gated |
| Monitoring | `apps/api/src/operations-monitor.mjs` | Redacted operator probes; no public monitoring endpoint |
| Versioned release | `scripts/release-dry-run.mjs` | Manifest policy and dry-run only; no final release published automatically |

## Security and deployment boundaries

The service is **Testnet-only**; there is no mainnet switching in the operations server. Separate **actual** public HTTPS staging, independent TLS validation, wallet signature evidence, operational alert delivery, durable restore drills and external security review are needed before real rollout. Mock tests do not prove network verification, security certification or funds recovery.

The existing `docs/operations/deployment.md`, `docs/operations/secure-api.md`, `docs/threat-model.md` and `docs/verification/testnet.md` provide additional constraints. See `docs/operations/issues-85-86-staging.md` for the container deploy path and `docs/operations/monitoring.md` for private observability.

## Data lifecycle

1. A user chooses a classic Testnet transaction, and the server independently checks its matching ledger operation before recording the request.
2. The signed request is nonce/expiry/domain bound, persisted and shown privately in the recipient inbox.
3. Recipient consent is signed separately and **never** authorizes arbitrary transfers.
4. A separately signed outgoing refund, if any, is matched against its own observed ledger operation. Partial and complete refunds are accounted with globally unique operation IDs.
5. Audits and retention controls preserve necessary verification data. Backups must be encrypted and restore tested in isolation.

No service secret, user wallet seed or signed private request content belongs in build logs or a public CI artifact.
