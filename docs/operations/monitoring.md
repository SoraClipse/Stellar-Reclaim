# Issue #87 — Testnet monitoring

`OperationsMonitor` in `apps/api/src/operations-monitor.mjs` collects **operator-only** component health; it must not be exposed as an unauthenticated endpoint on the public API. It probes the Testnet Horizon network passphrase, read-only SQLite `PRAGMA quick_check`, and expired worker leases; transient errors and invalid replies fail closed. Probe execution is bounded to 100–3000 ms. **A clean database check does not prove that a worker is making progress**, and a provider responding with the expected passphrase is not independent consensus.

`createTestnetMonitor({horizonUrl,dbPath,workerDbPath})` wires the existing provider probe and read-only database checks. Monitoring can report `healthy` or `degraded`; it always sets `settlementFinalityVerified:false`. `metrics(snapshot)` emits a private Prometheus-compatible payload using only static component labels, counters, and up/down gauges. No wallet addresses, request hashes, IPs, raw errors, secrets, note fields, database paths or transaction metadata are emitted.

`deploy/monitor-alerts.yml` holds example Prometheus alerting thresholds for readiness, provider, database and worker failures. Configure scrape credentials, strict network allowlisting and retention outside the repository; do not allow the public Internet to access raw metrics. Connect these alerts to a private incident pager. Only run production monitoring following a separate change-control and security approval.

## Deterministic tests

```sh
node --experimental-strip-types --test apps/api/test/issues-85-89.test.mjs
```

Tests inject provider/network failures, storage unavailability, worker lease expiration, timeouts and private-data-shaped error messages. A simulated failure is **not** evidence of a live outage, a running worker, or deployed alert infrastructure. Review real alert firing/clear evidence and false-positive rates during a permitted Testnet staging exercise.
