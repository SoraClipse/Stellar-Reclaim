# Security scan triage and ownership

Security scan failures block release pending investigation. Scan outputs may contain public transaction hashes; they must never contain seeds, private signing keys, mnemonic phrases, private user data, bearer session tokens or wallet signing messages.

**Severity:** Critical and high findings require immediate maintainer assessment before merge. Medium vulnerabilities must be triaged with an owner and tracked issue before release. Low/info findings are recorded and prioritized according to exposure. A false positive must have a reproducible explanation and a scoped, time-bounded exception reviewed by a maintainer; this policy does not permit blanket ignores.

**Detection:** The workflow runs frozen-lockfile npm dependency analysis using `pnpm audit --audit-level high`, deterministic adversarial security tests, and a source secret-pattern scan. A dependency advisory finding must record package, affected version, reachable code path, minimum fixed version, scanner output and an owner. A secret finding must trigger immediate key revocation outside CI, investigation of git history and redaction of all logs.

**Remediation:** Prefer the smallest secure dependency bump and lockfile update; rerun `corepack pnpm install --frozen-lockfile`, all tests, typecheck, and production build. Do not disable audit for an unreviewed vulnerability. If a fix is not yet possible, the PR must remain blocked or the maintainers must explicitly accept a documented exception after threat review. No exceptions are implemented by this workflow.

**Blind spots:** This static scan is not a penetration test, live wallet-integration test, independent third-party provider check or proof of mainnet readiness. Re-run on the default branch and on security-sensitive PRs.
