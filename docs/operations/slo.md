# Local API performance baseline and operational thresholds

This document defines a **reproducible synthetic development benchmark**, not a production SLO claim or evidence of deployment. Run it only on Node.js >=22.16.0. It calls the actual secure API handler and SQLite storage **in process**, using real SEP-53 signatures and a **locally injected fake payment ledger**. No HTTP listener, Horizon requests, wallet extension, or public-network RPC load is involved.

## Reproduce the baseline

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm load:local
```

For an explicitly bounded variant:

```sh
RECLAIM_LOAD_LOOKUPS=16 RECLAIM_LOAD_INBOX=16 RECLAIM_LOAD_CONCURRENCY=4 RECLAIM_LOAD_DELAY_MS=2 corepack pnpm load:local
```

The harness creates and deletes a temporary SQLite database for each scenario, authenticates generated wallets, seeds one signed request, and alternates lookup-backed request submissions with authenticated inbox reads. It runs once with a fake healthy provider, once with the same fake provider made unavailable after seeding. All submitted request hashes and signatures are unique. The workload exercises **`POST /v2/requests`** (which performs the ledger lookup) and **`GET /v2/inbox`**; the API does not currently expose a standalone unauthenticated payment-lookup endpoint.

The program prints JSON containing **observed** `lookup.p50Ms`, `lookup.p95Ms`, `inbox.p50Ms`, `inbox.p95Ms`, wall time, approximate throughput, maximum queued jobs, maximum in-flight requests, completed/pending counts, status codes and per-scenario thresholds. Latencies are computed with the monotonic performance clock; p95 uses the nearest-rank method. Record the printed results **with the Node version, host specifications, and fixture configuration** when comparing runs. Numbers are environment-dependent and **not pre-filled or invented here**. The benchmark reports an explicit `passed` boolean without treating timing variation as a CI failure by default. Set `RECLAIM_LOAD_ENFORCE=1` only in a controlled, calibrated benchmark environment.

## Provisional local-development thresholds

| Metric | Target | Behavior checked |
| --- | ---: | --- |
| Healthy signed lookup p95 | 500 ms | Valid request returns 201 |
| Healthy authenticated inbox p95 | 250 ms | Inbox returns 200 |
| Provider-outage signed lookup p95 | 500 ms | Upstream unavailable returns 503 without false verification |
| Provider-outage inbox p95 | 250 ms | Inbox still returns 200 with previously persisted requests |
| Concurrency | <= 8 | Maximum in-flight requests never exceeds configured bound |
| Pending after drain | 0 | Every queued operation completes |
| Public RPC requests | 0 | Ledger factory always returns fake in-memory responses |

These are **illustrative local synthetic guardrails**, not negotiated availability guarantees or estimates of real Stellar Horizon performance.

## Hard workload limits and graceful degradation

Default per scenario: **16 ledger-backed signed submissions + 16 inbox requests**, **4 concurrent workers**, **2 ms simulated ledger delay**. Maximum per scenario: **32 lookup requests, 24 inbox reads, 8 concurrent workers, and 100 ms fake RPC delay**. Every run generates distinct actors, transaction references and a fresh SQLite file. The fake RPC is called once for the seed plus once per lookup. No retry flood or unbounded concurrency is permitted. Invalid settings fail before creating the fixture.

On injected ledger outage, signed request submissions must return **HTTP 503** with the code `ledger_unavailable`; they must **not** claim that a transfer has been verified. Inbox reads must remain **HTTP 200**, use only already saved data, and must not require ledger RPC availability. The script validates both response paths; a wrong status, missing persistence, or accounting discrepancy fails the benchmark. Queue metrics establish bounded *harness* scheduling, not production server queue discipline or end-to-end overload behavior.

## Security, trust and production limitations

This is **not a network-load generator** and must not be adapted to scan public Horizon endpoints, enumerate wallets, or bypass the API's abuse controls. All private test signing keys are generated locally, never printed, and deleted with the fixture. No user wallet keys are used. Synthetic measurements exclude real TLS, HTTP proxying, remote network jitter, true Horizon rate limits, persistence under competing processes, and deployment characteristics. Fault-injected 503 responses demonstrate service isolation **only for the tested in-process failure mode**, not production resilience.

The existing API uses account- and endpoint-based rate limits; workload bounds are intentionally below them. Local SQLite durability is used, but the fixture is ephemeral. The project remains Testnet-focused, unaudited, and not production-ready.

For verification run `corepack pnpm test`, `corepack pnpm lint`, `corepack pnpm typecheck`, and `corepack pnpm build`. CI includes `tests/load/recovery-api.test.mjs` with positive, negative, outage and bound checks; the standalone benchmark is opt-in because timing depends on the runner.
