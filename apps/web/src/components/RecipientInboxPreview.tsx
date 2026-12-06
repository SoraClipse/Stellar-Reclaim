import React from 'react';
import {PRIVATE_INBOX_GUARD} from '../request-accessibility.js';

/** Privacy-preserving preview: do not render, cache, or announce private inbox data. */
export function RecipientInboxPreview() {
  return <section className="panel" aria-labelledby="page-title">
    <p className="eyebrow">TESTNET DEVELOPMENT PREVIEW</p>
    <h1 id="page-title" tabIndex={-1}>Recipient inbox</h1>
    <p className="lead">Only an authenticated recipient may review recovery requests or record a decision.</p>
    <div className="empty-state" aria-labelledby="inbox-access-heading">
      <h2 id="inbox-access-heading">Authentication required</h2>
      <p>{PRIVATE_INBOX_GUARD}</p>
      <p>Integration pending: No private inbox data is loaded, announced, or displayed.</p>
      <button type="button" disabled aria-describedby="inbox-access-heading">Wallet connection unavailable</button>
    </div>
    <p>Accepting a request records voluntary consent only; it cannot transfer or recover funds.</p>
  </section>;
}
