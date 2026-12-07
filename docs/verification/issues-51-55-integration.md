# Issues #51–55: wallet payments, voluntary refund XDR, assets, fees and settlement

These are **Testnet-first** modules. Synthetic tests do not mean a real Freighter
transaction was signed, a refund was submitted, or an issued-asset Testnet proof
was captured. No server keys exist in these modules.

## #51 Bounded payment retrieval

`WalletPaymentHistory.list(account,cursor,limit,signal)` queries a fixed Testnet
Horizon origin. Call it only after a wallet/session principal has been authenticated
and bound to the exact `account`; do not accept an unverified account parameter
as proof of ownership. Pagination uses validated numeric operation paging tokens,
up to 50 records per page. Source/destination, transaction hash and operation index
are preserved. The client fails closed on inconsistent account or network evidence,
oversized JSON, cancellation and timeouts.

## #52 Wallet-authorized refund

`prepareVoluntaryRefund` constructs unsigned SDK Testnet XDR with one classic
payment and the signed request digest as a 32-byte hash memo. It validates the
exact original asset, recipient/source, return destination, verified remaining
amount, account sequence, fee and account trustline snapshots. Review the XDR
and `inspectClassicRefund` preview before calling `approveVoluntaryRefund`,
which requires an explicit yes and an injected wallet signing port. The server
never possesses wallet keys or submits the transfer.

The account snapshots and request must be acquired from authenticated, trusted
sources. Do not pass user-forged balance or settlement fields directly into the
builder; the module is designed for a trusted caller.

## #53 Issued assets

`validateRefundAsset` compares code **and full issuer**, while
`validateRefundTrustlines` checks authorization, sender balance and
recipient receiving capacity (unless the receiver is the issuer).
The tests exercise XLM and synthetic issued-asset fixtures, including
issuer substitution, missing trustline and insufficient capacity.

**Outstanding mandatory proof:** The issue explicitly requires a real
issued-asset and XLM Testnet payment/return proof, recorded and independently
verified against live Horizon. The mock fixtures here are not that proof.

## #54 Fee and transaction preview

`inspectClassicRefund` decodes the actual unsigned SDK envelope, validates
source, destination, sequence, amount, fee, single payment operation and
time bounds, and exposes the transaction fee separately in XLM. Soroban
simulation is explicitly **false**: this is a classic payment, not a contract.

## #55 Automatic settlement integration

`SettlementProjection.read(digest)` projects only persisted rows from
`VerifiedRefundStore`, with any two-provider `ReconciliationEvidence`
displayed separately. It never creates a settlement record and does not
treat user-entered transfer hashes as verified refunds. The existing
`runAutomaticRefundBatch` is the sole two-source fenced reconciliation path
for automatic credits. Event replay and partial/full accounting are exercised
with deterministic SQLite regression tests.

## Reproducible checks

```sh
corepack enable
corepack pnpm install --frozen-lockfile
bash scripts/verify.sh
corepack pnpm audit --audit-level high
```

CI green proves the code compiles and the synthetic tests pass, not a
real extension signature or issued-asset on-ledger flow. Do not claim
production readiness or close #53 without its authentic Testnet evidence.
