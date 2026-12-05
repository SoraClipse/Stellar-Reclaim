# Wallet dashboard (issue #42)

The standalone `apps/web/src/wallet-dashboard.ts` module provides a
**Testnet-only**, **read-only** account dashboard. It does not connect to
Freighter, Horizon, or the authenticated API. Data is passed by the
`AccountSummaryPort.load(account, signal)` interface; the caller is responsible
for wallet consent, authorization, source verification and account ownership.

## Example integration

```ts
import {WalletDashboard, renderWalletDashboard} from './wallet-dashboard.ts';

const dashboard = new WalletDashboard({
  async load(account, signal) {
    // Replace with an explicitly authorized Testnet-only adapter.
    // Never return another wallet's balances or recovery summaries.
    // This fixture is NOT a live network integration.
    if (signal.aborted) throw Error('cancelled');
    return {account, network: 'testnet', balances: [], recoveries: []};
  }
});

const root = document.querySelector<HTMLElement>('#wallet-dashboard');
if (root) {
  renderWalletDashboard(root, dashboard.snapshot);
  // After a separately verified wallet connection:
  // await dashboard.selectAccount(connectedAccount);
  // renderWalletDashboard(root, dashboard.snapshot);
  // On account change or disconnect, call disconnect() immediately.
}
```

Call `selectAccount(account)` for an authorized account. Render its initial
`loading` snapshot immediately, and render the returned snapshot after loading.
Call `disconnect()` on wallet disconnect; a switch aborts the prior request,
clears private balances/recoveries synchronously and ignores stale responses.
A failed request displays a generic error instead of leaking provider messages.

The module verifies exact account identity and the `testnet` network marker;
it validates non-negative decimal amounts to seven fractional digits. A Testnet
badge and empty/error states are rendered with `textContent`, not raw HTML.
Amounts and recovery statuses are **supplied summaries**, not proof of settlement.
An `accepted` recovery is not a refund; independent verification and explicit
wallet authorization are needed for any voluntary transfer.

## Verification

`node --experimental-strip-types --test apps/web/tests/wallet-dashboard.test.mjs`

Repository-wide checks: `bash scripts/verify.sh` or separately
`corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm test`,
`corepack pnpm build`. These are offline checks, not live Testnet evidence.

The production wallet adapter, server wiring and any changes to the existing
legacy page are intentionally out of scope.
