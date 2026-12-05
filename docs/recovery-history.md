# Sender recovery history (#46)

The isolated history module consumes an authenticated, paginated sender-history
port. The adapter must enforce the session's sender and Testnet scope on the
server, supply opaque cursors, and return only independently verified lifecycle
events. The current module is not a deployed history endpoint.

Connect with the current classic account and session, call next for each page,
and render the returned rows with renderHistory. Disconnect on wallet changes
or session expiry. In-flight results are discarded after disconnect. The port
must propagate authentication errors rather than return another account's data.

The core state machine validates event order and refund accounting. Amounts are
formatted from integer stroops without floating-point rounding. Consent or a
submitted transaction does not count as a verified return. Expiry is displayed
for undecided requests. No transfers or reversals are initiated.

Amounts are in the request's asset units; the host must provide asset identity
alongside the history view. Fixtures are synthetic and not live ledger evidence.

Focused validation: node --experimental-strip-types --test apps/web/tests/recovery-history.test.mjs
Full validation: bash scripts/verify.sh
