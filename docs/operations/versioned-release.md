# Versioned release dry-run and approval gate — Issue #89

A versioned release is an **opt-in, separately approved operation**; this branch **does not publish a GitHub release, tag the source, deploy the application or certify Testnet readiness**.

## Strict dry-run checks

`scripts/release-dry-run.mjs` validates SemVer-formatted tags (`vMAJOR.MINOR.PATCH` or `-rc.NUMBER`), SHA-40 commit refs, a nonempty changed-file range, a clean worktree, a strict merge-base relationship, no existing tag, safe changed-file paths and five separately completed checks (lint, typecheck, tests, build and dependency audit). It rejects the unchanged baseline, divergent history, invalid tag names, dirty trees, missing checks and suspicious secret/database filenames. Its manifest includes actual Git HEAD/baseline SHAs, an actual commit count, actual changed-file names, a SHA-256 digest of the manifest, and explicit `dryRun:true`, `tagCreated:false`, `releasePublished:false`, and `publicationAllowed:false` flags.

## Run offline

From a **clean, checked-out, verified** release candidate:

```sh
bash scripts/verify.sh
corepack pnpm audit --audit-level high
git rev-parse HEAD
git merge-base BASELINE_SHA HEAD
```

After the independent commands succeed, for an authorized **local, protected dry run only**:

```sh
RELEASE_VERIFIED=yes \
RECLAIM_RELEASE_TAG=v0.1.1-rc.1 \
RECLAIM_RELEASE_BASE_SHA=THE_40_HEX_BASELINE_SHA \
node scripts/release-dry-run.mjs > release-evidence.json
```

`RELEASE_VERIFIED=yes` means the operator confirms the listed checks; the script cannot independently attest those checks were executed. The manifest is therefore labelled **offline-policy-only**. CI in this PR runs its own test/verification job; a GitHub Actions artifact can provide separate actual logs. Never claim this tool alone provides CI provenance or security approval. No release/tag creation is performed by this script even if it exits 0.

## Release notes

Copy `docs/releases/CHANGELOG.template.md` into a reviewed release-note entry. Cite the actual version, selected commit, CI run URL, acceptance statuses, any skipped test, identified open risks and the real staging smoke record if performed. Do not substitute a fabricated Testnet URL or an example wallet transaction for verified evidence.

## Final publication gate — **separate**

Publishing and creating Git tags are deliberately **not automated by this branch**. A maintainer must independently approve release version and notes, complete Testnet deployment and rollback verification if applicable, confirm secrets protection, review dependency audit and security signoff, and then publish manually under repository permissions. Any mainnet or full-product launch requires a separate explicit approval, independent security and operational review, and live wallet/ledger integration evidence.

In particular, successful code-quality CI, release-manifest generation or a mock HTTPS response does **not** prove real public Testnet deployment.
