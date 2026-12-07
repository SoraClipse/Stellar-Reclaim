# Issue #82 — Bounded adversarial security findings report

**Suite:** `tests/adversarial/security-property.test.mjs`, using throwaway Ed25519 keys and SQLite test databases. Test cases contain no real funds or account secrets.

**Observed checks and expected result:**
- 256 deterministic seeded malformed-request mutations: invalid canonical fields rejected
- Invalid amounts, negative and overflow stroops: rejected without rounding
- Sender signature tampering, changed signer, origin, network, nonce, requested amount and recipient: rejected
- Signed recipient decision nonce/network substitution: rejected
- Sixteen same-nonce conditional challenge-consumption attempts: exactly one accepted
- Expired/revoked/wrong-origin bearer sessions: fail closed
- Twelve concurrent duplicate refund insertions: only one credit; cross-request reuse, wrong network and overpayment rejected

**Findings:** No new high-impact bypass was confirmed in the exercised synthetic corpus. A successful bounded corpus is not proof that arbitrary malicious inputs are safe. The test's SQLite contention uses concurrent asynchronous callers within one Node process; it does not fully model separate processes, network partitions or multiple replicas.

**Remaining risk and triage:** Review live wallet-extension authorization boundaries, API concurrency under multiple independent writers, actual deployed authorization logs, and independent Horizon provenance before production. Do not claim that this suite replaces an external audit. Security scan failures are triaged under [the project security triage policy](security-scanning-triage.md).

**Reproduction:** `corepack pnpm install --frozen-lockfile && corepack pnpm security:adversarial`. The dedicated workflow publishes its own UTC run conclusion and test summary on GitHub Actions. The regression tests use fixed fuzz seed `0xdecafbad`; they intentionally do not contain private signing keys.
