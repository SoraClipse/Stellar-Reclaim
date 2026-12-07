# Issue #37 — Security review and release gate

**State: NOT SIGNED OFF — NOT PRODUCTION SAFE.** This document is a contributor-prepared review packet and reproducible set of checks. It is **not** the independent security audit, qualified external reviewer report, or maintainer approval requested by #37.

## Threat model and controls

| Threat | Current control / unresolved evidence |
| --- | --- |
| SEP-53 phishing, incorrect message-prefix/domain or signer spoofing | Both client and server independently verify the signed prefix/hash, account, domain and Testnet passphrase; only classic G keys supported. Real installed-extension vectors remain required. |
| Delegated multisig, thresholds, muxed deposit accounts | Deliberately unsupported. Classic G public-key verification alone cannot prove delegated signer thresholds. Do not advertise multisig/muxed authority. |
| Challenge replay, expired or swapped sessions | SQLite nonce consumption is atomic; bearer token hash is persisted; client memory-only session clears on 401/403; review cross-device logout/revocation before public exposure. |
| Leaked inbox or public receipts | Inbox requires authenticated recipient; public receipts are redacted. Independently assess metadata inference and correlation. Database and backup data require restricted permissions and an approved retention policy. |
| False credit, duplicate partial refunds, wrong issuer | Horizon network identity, payment field/issuer and durable global unique operation key; single upstream Horizon remains a trust assumption unless independently administered corroboration is deployed. |
| XSS / HTML injection / CSRF / CORS | React escapes dynamic text, JSON-only API, exact-origin checks, bearer header, no browser cookies. CDN script CSP and reviewed local bundling remain a release blocker. |
| SSRF, malicious upstream redirects / oversized bodies | Fixed Horizon origin, bounded operation counts and JSON sizes, redirect rejection. Verify all deployment proxies disallow client-selected upstreams and overbroad X-Forwarded trust. |
| Impersonated proxy headers / interception | Loopback development only; TLS termination and trusted reverse proxy have not been independently assessed. |
| Race, duplicate refund and SQLite transaction integrity | Atomic uniqueness/BEGIN IMMEDIATE guards; run external multi-process and hostile workload assessment on exact deployed infrastructure before public launch. |
| Supply chain / disclosure | Locked pnpm dependency graph and SCA gate; review GitHub action SHA pinning, imported browser CDNs, scanner coverage and manual secret-history scanning before release. |

## Reproducible reviewer checklist

Run on the exact commit SHA and save dated CI links (not hand-copied pass assertions):

```sh
corepack enable
corepack pnpm install --frozen-lockfile
bash scripts/verify.sh
corepack pnpm audit --audit-level high
node --experimental-strip-types --test apps/web/tests/v2-api-security-fuzz.test.mjs apps/web/tests/v2-contract-regression.test.mjs
```

Check source and Git history for secrets with a dedicated secret scanner, run CodeQL or equivalent SAST on the full project, and attach exportable findings. A dependency audit alone is not SAST or a full secret scan. Keep all sensitive evidence private.

## Privacy and acceptable use

- Retention/deletion is **not yet approved**: operational SQLite challenge/session, recovery and notification records and their backups require a formal schedule, legal review, account deletion rules and evidence-preservation exception policy.
- Never place seed phrases, bearer tokens, personal notes or private wallet signatures in public reports. Redact public addresses where needed to prevent linkage.
- Only Stellar **Testnet** and direct classic G-account payment flows are supported at present. Users must have voluntary consent of the original recipient. No coercive collection, refund guarantees, transaction reversal, third-party scraping, illicit asset seizure or unauthorised stress testing.
- Report vulnerabilities privately using the repository SECURITY.md procedure; do not publish working exploits or private user records.

## Required independent approval record (unfilled)

- Exact audited commit SHA / deployed image digest: **PENDING**
- Reviewer identity, organization, scope and independence/conflicts statement: **PENDING**
- SEP-53/multisig, database race, privacy, client XSS and proxy trust findings: **PENDING**
- Reproducible fuzz/SCA/SAST/secret-scan outputs and resolved high/critical findings: **PENDING**
- Reviewed privacy retention/deletion decision: **PENDING**
- Real Freighter extension Testnet signature and end-to-end staging evidence: **PENDING**
- Maintainer release decision, identity, UTC timestamp and signature: **PENDING**

**Release decision: BLOCKED.** An outside reviewer and authorized maintainer must fill and approve this checklist. Do not close Issue #37 based solely on this contributor packet or a passing CI job.
