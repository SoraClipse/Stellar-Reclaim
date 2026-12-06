# Offline Stellar payment conformance fixtures (issue #20)

The corpus in `tests/fixtures/ledger/manifest.json` is **synthetic** and
contains no customer material, wallet seeds, signatures, or real transaction
identifiers. Account StrKeys are deterministic public-address examples.
Transaction hashes are artificial repeated hexadecimal digits, and all
ledger/operation records are deliberately hand-authored Horizon-shaped JSON.
No authentic Stellar envelope XDR is included.

Run `corepack pnpm test` (or `node --experimental-strip-types
--test tests/conformance/payment-conformance.test.mjs`) to execute the
conformance corpus without outbound network access.

Each case runs through the production `StellarLedgerClient.lookup` and
`normalizePayment` implementations using a deterministic in-memory Horizon
transport. Positive cases verify exact stroop amounts, network, asset and
operation index; negative cases assert specific fail-closed error kinds.
The test also verifies bounded requests, expected network host selection and
redirect blocking.

Coverage includes public and testnet XLM, alphanum4/alphanum12 credit assets,
a fee-bump-shaped transaction response, multi-operation indexing, unsupported
contract operations, a valid muxed destination plus deliberate muxed identity mismatch, strict-send path payment, bad decimal
precision, invalid issuer, transaction failure, network mismatch and operation
hash mismatch.

## Limits and security assumptions

- The fixture labeled fee bump exercises **normalization of an operation in
  fee-bump-shaped transaction metadata**, not XDR decoding or signature
  verification. The current ledger adapter does not decode signed envelopes.
- Muxed address coverage includes a synthetic correctly checksummed M-address
  and rejection of inconsistent muxed IDs. It does not establish wallet interoperability.
- The synthetic cases do **not** establish live public/testnet transaction
  acceptance, ledger finality, Horizon trustworthiness, wallet compatibility,
  refund authorization, network deployment or production readiness.
- `Horizon` is injected, not contacted. Upstream correctness is limited by
  the fields actually validated by the existing adapter.
- Never use real customer identifiers, recovery keys, signatures or private
  evidence in this publicly versioned corpus.

To add a case, use a distinct ID and synthetic hash; declare the expected
normalized result or explicit `LedgerError.kind`. Only add cases backed by
the current adapter's supported public interfaces. Real network/SDK conformance
and positive muxed-account envelope coverage require separate integration
fixtures and should not be represented as passing here.
