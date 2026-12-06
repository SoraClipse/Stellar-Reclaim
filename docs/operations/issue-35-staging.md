# Issue 35 — secured staging deployment and recovery gates

This implementation is **Testnet only**. It has not been penetration tested and does not constitute an independently audited or live production environment. **Never expose the loopback Node upstream directly to the Internet.**

## Topology and prerequisites

Deploy one host with a reviewed HTTPS reverse proxy (Caddy/nginx or equivalent) listening on 443, redirecting HTTP to HTTPS, with a trusted public certificate and DNS. Bind the Node upstream to `127.0.0.1` only; do not publish its port. Set your proxy to *drop all client-supplied* `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Reclaim-Proxy-Secret` headers, then insert exactly: `X-Forwarded-Proto: https`, `X-Forwarded-Host: recover.example.org`, `Host: recover.example.org`, `X-Reclaim-Proxy-Secret: <shared secret>` and `X-Reclaim-Client-IP: <validated connecting client IP>`. Keep the secret in the proxy's separate root-readable configuration. Rotate it during change windows. No CDN-origin bypass is acceptable.

Generate 48+ cryptographically random URL-safe bytes. Run the API under an unprivileged dedicated OS account. Separate the persistent DB directory from the web root and use a private 0700 volume. Ensure all storage, backup files, WAL and SHM files are restricted to that account. Encrypt the volume and offsite backups with platform-managed keys; the application does not provide SQLite file encryption. Example templates: [`deploy/Caddyfile.example`](../../deploy/Caddyfile.example) for certificate-terminated HTTPS and [`deploy/reclaim-api.service.example`](../../deploy/reclaim-api.service.example) for a dedicated unprivileged systemd process. Ensure the Caddy service has the same proxy shared secret in its own protected environment. Caddy must inject `X-Reclaim-Client-IP` from `{remote_host}`; all direct requests lacking this authenticated, validated client address are rejected. The Node service bounds sockets, headers, requests and process memory. Enable a host firewall that exposes only 80/443, not 8787.

Use the **same** `RECLAIM_LIMIT_DB_PATH` across all local workers; SQLite files are **not** safe as a distributed limiter across hosts/network filesystems. A multi-host deployment requires a shared transactional external limiter and has **not** been implemented.

```sh
export RECLAIM_DEPLOYMENT=tls-proxy
export RECLAIM_ORIGIN=https://recover.example.org
export RECLAIM_DB_PATH=/var/lib/reclaim/reclaim.sqlite
export RECLAIM_LIMIT_DB_PATH=/var/lib/reclaim/rate-limit.sqlite
export RECLAIM_PROXY_PEERS=127.0.0.1
export RECLAIM_PROXY_SHARED_SECRET='<random-url-safe-secret>'
export PORT=8787
corepack pnpm install --frozen-lockfile
node --experimental-strip-types apps/api/src/operations-server.mjs
```

The application defaults to a development-only loopback server; this deployment entry point refuses to start without explicit `RECLAIM_DEPLOYMENT=tls-proxy`, HTTPS origin, private distinct DB paths, loopback proxy allowlist and proxy secret. It returns no-store, no-sniff, HSTS and content isolation headers, redacted request-path-only JSON traces, and fail-closed wallet/endpoint/IP limits. Proxy errors must be verified before routing real traffic.

## Backups and recovery

After draining traffic, issue an integrity-checked SQLite snapshot with:
```sh
node scripts/ops-backup.mjs backup /var/lib/reclaim/reclaim.sqlite /private-backups/reclaim-YYYYMMDD.sqlite
node scripts/ops-backup.mjs verify /private-backups/reclaim-YYYYMMDD.sqlite
```
Store encrypted backups off-host with restrictive retention/access controls. For restore, stop all API processes, verify a backup **before** replacing a DB, restore to a new private 0700 directory with file mode 0600, and run the smoke test; **never restore while a writer is active**. Validate the recovery by finding a non-sensitive known record and by running the integrity checks on the restored database. Backup does not capture later events; document the backup interval as your RPO and rehearse restart times to measure your actual RTO. Example target (not achieved or certified): RPO <= 24 h, RTO <= 4 h. Never commit customer data or backups.

## Credential retention

Expired challenges and API bearer sessions can be purged after a configurable grace period, using `node scripts/ops-maintenance.mjs prune /var/lib/reclaim/reclaim.sqlite` while operators have approved maintenance access. The default grace period is 24 hours after expiry. Do not purge recovery requests, recipient consents, receipts, settlement provenance or ledger evidence automatically: first establish legally reviewed retention and incident-hold procedures.

## Provider health monitoring

An opt-in private operator probe validates the selected Horizon endpoint reports the exact Stellar Testnet network passphrase; it times out, fails closed and emits only a redacted status and duration. Configure a trusted HTTPS Horizon root via `RECLAIM_HORIZON_HEALTH_URL=https://horizon-testnet.stellar.org/` and run `node --experimental-strip-types scripts/ops-provider-health.mjs` from a private monitoring agent. Schedule repeated checks using your host monitoring system and alert on sustained failures. A passing probe **does not certify ledger independence, refund settlement or API readiness**, nor does it establish production monitoring.

## Staging, alarms and incident response

CI checks HTTP proxy-header rejection, challenge rejection under wrong network, real two-connection limiter contention, DB restart, snapshot restore, and frozen-lockfile tests. Before deployment, run authenticated-endpoint penetration testing against a disposable Testnet environment, investigate CSRF/Origin, hostile Host and forwarding headers, TLS downgrade, replayed signatures and denial of service. Exercise restart, concurrent POSTs, locked DB, proxy outage and proxy-secret rotation. Monitor 5xx/429 rates, request latency, disk capacity/inodes, backup age, process restarts, TLS certificate expiry, volume encryption, provider health and WAL growth. Alert through your hosting provider. Logs intentionally omit wallets, signatures, authorization headers, request bodies and secrets; retain operational logs only for an explicitly approved window. Health endpoint reflects local process/DB availability, **not** live ledger-provider health.

For an incident: disable proxy traffic; revoke/rotate proxy credential, inspect redacted metrics and audit logs, preserve a protected snapshot, restore after integrity verification, validate ledger evidence independently, then reopen in test-only mode. Operators must never request or hold wallet seeds. The service **never** signs a transfer or automatically moves funds.

**Remaining acceptance gates:** actual staging TLS rollout, monitored load test results, independently reviewed proxy configuration, multi-host distributed limiting (if deploying multiple hosts), encrypted offsite backups and timed restore drill, authenticated security review, formal secret-rotation procedure and operational alert routing. Do not mark issue #35 fully complete until those external gates are evidenced.
