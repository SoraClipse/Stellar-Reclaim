# Issues #76–#80 — measured critical-path coverage baseline

Source: [successful GitHub Actions run #47826496970](https://github.com/adebimpeabdulkabir6-boop/Stellar-Reclaim/actions/runs/47826496970), measured on Node.js v22.16.0 at branch commit `737e13abd7bae6d25e9715156b2261a4f9efb7fb`. The run executes `node scripts/coverage-baseline.mjs` using Node's built-in V8 test coverage collector, with six explicitly configured source targets and six test suites.

| Measured source file | Lines | Branches | Functions |
| --- | ---: | ---: | ---: |
| `apps/api/src/secure-service.mjs` | 91.49% | 73.05% | 84.62% |
| `apps/api/src/session-lifecycle.mjs` | 100% | 84.21% | 87.50% |
| `apps/api/src/refund-store.mjs` | 100% | 82.86% | 100% |
| `apps/api/src/settlement-projection.mjs` | 100% | 92.31% | 100% |
| `apps/api/src/recovery-webhooks.mjs` | 89.02% | 86.21% | 89.29% |
| `packages/auth/src/sep53.ts` | 100% | 80% | 100% |

**Targeted coverage tests:** 19 passed, 0 failed, 0 skipped. **Full repository tests:** 241 passed, 0 failed, 1 skipped. Lint, typechecking, build and high-severity dependency audit passed. The associated workflow artifact is named `issues-76-80-coverage-baseline`.

These measurements are a **snapshot from that specified commit**, not a guarantee that later code changes preserve identical percentages. The CLI and source configuration reproduce the baseline against the current commit; the CI workflow checks for test failures and missing source measurements. Coverage is scoped to selected files, not the entire codebase, and percentages cannot replace an independent security review, real provider validation or production readiness assessment.

Significant uncovered areas include error and exceptional branches; future regression work should prioritize them. The focused regression suite explicitly exercises authentication scope and expiry, logout replay protections, consent-gated settlement, cross-request duplicate transfer rejection, overpayment prevention and transactional rollback.

To regenerate and retain the measured JSON report:

```sh
COVERAGE_REPORT_FILE=coverage-baseline.json node scripts/coverage-baseline.mjs
```

See [implementation and integration guide](issues-76-80-integration.md) for usage and trust boundaries.
