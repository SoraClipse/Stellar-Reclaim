# Recipient inbox (V2-06)

Mount the standalone inbox with a caller-owned element and RecipientInbox.
The session port must return the verified wallet account and bearer token
obtained from the existing v2 challenge/auth exchange. Keep tokens in memory;
never persist or log them. The server's existing recipient-scoped inbox query
and decision authorization are the security boundary. The response does not
include recipient identity, so the client cannot independently verify row ownership.
The caller must unmount immediately on wallet disconnect, account or network
change, and session expiry. Supply a SEP-53 message signer for the exact bytes
and a cryptographically random 32-byte hex nonce. The tests use synthetic
sessions and signatures, not real wallet verification.

Accept and decline use the existing v2 decision endpoint and its canonical
message format. Neither action sends funds. The server verifies signatures,
expiry, recipient ownership and duplicate decisions. Shared routes are unchanged;
live wallet integration remains the broader #33 release gate.

Focused verification: node --experimental-strip-types --test apps/web/tests/recipient-inbox.test.mjs
