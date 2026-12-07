# Railway Testnet staging deployment

**Project:** Stellar-Reclaim (Railway)  
**Environment:** testnet  
**Service:** stellar-reclaim-app  
**Public staging URL:** https://stellar-reclaim-app-testnet.up.railway.app/  
**Health endpoint:** https://stellar-reclaim-app-testnet.up.railway.app/health

## Architecture

The GitHub repository is deployed as a pinned Node.js multi-stage image using `deploy/Dockerfile.railway`. An HTTPS-terminating Railway edge forwards only the public application port (8080) to `deploy/railway-gateway.mjs`, which serves the built React UI and forwards `/v2/` requests to the existing hardened operations API. That API listens on `127.0.0.1:8787` inside the same container only. The gateway supplies an ephemeral in-memory proxy secret and builds trusted upstream headers from the actual socket peer rather than trusting client forwarding headers.

A persistent Railway volume is mounted at `/data`, with private permissions and non-root UID/GID 10001 before either listener starts. The database paths are `/data/recovery.sqlite` and `/data/limits.sqlite`. Do not move these to an ephemeral directory. No wallet seed, server signing key, automatic refund transfer or mainnet operation is required.

## Deployment configuration

Railway service: `stellar-reclaim-app`, branch `deploy/railway-testnet-gateway` for initial staging verification. After the PR is merged into main, change the Railway service source to `main` to prevent continued deployment from the feature branch.

Variables: `PORT=8080`, `RECLAIM_ORIGIN=https://stellar-reclaim-app-testnet.up.railway.app`, `RECLAIM_NETWORK=testnet`, `RECLAIM_DEPLOYMENT=tls-proxy`, `RECLAIM_DATA_DIR=/data`, `RECLAIM_DB_PATH=/data/recovery.sqlite`, and `RECLAIM_LIMIT_DB_PATH=/data/limits.sqlite`.

The upstream secret is generated at runtime; do not configure `RECLAIM_PROXY_SHARED_SECRET` as a publicly available shared variable. The frontend and API use the **same public HTTPS origin**, with no broad cross-origin API exposure.

## Observed validation — 7 December 2026

- Railway completed the multi-stage Docker build.
- The container reported `Stellar Reclaim Testnet gateway started`; Railway marked the service online with 1/1 replica and no reported failures or warnings.
- CI: https://github.com/SoraClipse/Stellar-Reclaim/actions/runs/47845127231 — success.
- Playwright Browser E2E: https://github.com/SoraClipse/Stellar-Reclaim/actions/runs/47845127191 — success.
- These are staging health and local-browser-suite checks, **not** proof of a completed real-wallet transaction workflow.

## Remaining launch gates

Run a real Freighter/Cactus Link Testnet browser session with two independently controlled funded Testnet wallets, submit a recovery request for an actual finalized Testnet payment, capture a signed recipient consent, have the recipient separately initiate a return in their wallet, submit its finalized hash, and verify the receipt and durable persistence after service restart. Record the Testnet explorer links and redact personal information. Confirm ledger-provider agreement and monitoring. Conduct an independent security review before production or mainnet claims.

The `/health` endpoint checks service availability but cannot demonstrate end-to-end recovery, wallet compatibility, or independent security validation. Keep this deployment Testnet-only.
