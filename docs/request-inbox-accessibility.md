# Accessible recovery request and recipient inbox preview (Issue #25)

The web workspace is a **development-only, Testnet-first preview**, not an authenticated deployed recovery interface. The request and inbox screens now expose real accessible navigation, form validation and protected empty states. The underlying recovery composer and recipient inbox API clients exist separately but are **not wired to the preview**. This work does **not** create or sign a recovery request, connect a wallet, load an actual private inbox, approve a payment, or demonstrate live network usability.

## Sender request journey

Open `/request` from the main navigation with Tab and Enter, or use the visible-on-focus **Skip to main content** link. After SPA navigation the heading is programmatically focused and the document title updates.

The form provides explicit visible labels, hints, `aria-describedby` associations, per-field `aria-invalid` state and red validation messages. The `Validate draft` button uses a standard submit handler and requires no pointer input. Invalid submission focuses the first field in DOM order; an accessible alert announces that fields need attention. The form checks only structural syntax (classic `G`-address appearance, 64-character hexadecimal transaction hash, 0–99 operation index and positive XLM decimal with at most seven places). **It does not validate the Stellar account checksum, prove account ownership, confirm transaction existence, inspect the actual payment or enforce on-chain amounts.**

Successful local validation uses a polite status message and focuses a newly mounted review region. No sensitive request fields are put in the live status/alert announcements. Review values are from user-entered text rendered through React text nodes, never `innerHTML`; they are not sent to the server or stored persistently. The review explicitly says no request was signed or sent.

## Recipient inbox journey

Opening `/inbox` renders an **authentication-required** state. The current frontend has no wallet adapter connected, so the unavailable action is visibly disabled. It does not call `/v2/inbox`, read or persist a token, mount `RecipientInbox`, or announce any private digest, account, transaction, request amount or decision before authentication. The separate secure API and typed recipient client remain unchanged and must be integrated later under wallet/session-aware controls. This prevents an unauthenticated UI from implying actual access.

## 360px and assistive technology manual checklist

The automated tests assert key DOM-source invariants and validation outcomes; they do **not** substitute for a browser and assistive technology audit. Verify these steps at a **360 × 800** viewport, at 200% browser zoom, with the keyboard alone, and with NVDA/Firefox and VoiceOver/Safari:

1. Press Tab at the homepage: the skip link appears and Enter moves to the main region. Navigation links are in a predictable order, with a visible focus outline and an announced current-page state.
2. Open `/request` using Enter. Screen-reader focus reaches the request heading; heading is announced once, without secret or private data.
3. Tab through each field. Its visible label and hint are announced. Submit empty fields via Enter; the first invalid input receives focus, its invalid state and inline error are exposed, and the non-sensitive error summary is announced.
4. Enter valid-looking synthetic input; activate **Validate draft**. Focus reaches the mounted review, and the page states that neither wallet verification nor request submission has occurred. No wallet modal or network request is started.
5. Visit `/inbox` before connecting a wallet. Confirm only the authentication-required text appears, no real digest, account, balances or request history is spoken; the unavailable wallet button cannot receive focus.
6. At 360px and 200% zoom, confirm the form is a single column, all text and 64-character hashes wrap, controls are at least 44px high, and there is no horizontal scroll.
7. Enable reduced-motion settings and verify no forced animation or focus trap. Use Shift+Tab to reverse through form fields and navigation; use browser Back/Forward to check heading focus on route changes.

## Developer verification

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm test
corepack pnpm lint
corepack pnpm build
```

`apps/web/tests/accessibility.test.mjs` covers positive and negative form validation, accessible semantics, route focus behavior, private pre-auth guardrails and narrow-screen CSS. All tests are offline and synthetic, so **real browser layout, AT output, live wallet authentication and authenticated request decisions remain unverified**.

## Security and limitations

- No password, seed phrase, signing key or wallet session should be entered into the request form.
- Typed public transaction references can still identify people on a public ledger; never collect or announce details without user intent.
- The existing API requires domain/network-scoped SEP-53 authentication. Do not bypass that service authorization when connecting the inbox later.
- Validation in a preview is never evidence that a mistaken payment or refund exists. Voluntary acceptance does not transfer funds.
- The React runtime is still loaded from a pinned external CDN; the existing deployment and supply-chain limitations remain.
