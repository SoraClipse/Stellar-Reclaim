/** Recipient-only view over the existing authenticated v2 API. */
export type Decision = 'accept' | 'decline';
export interface Session { account: string; network: 'testnet'; token: string; expiresAt: number }
export interface InboxItem {
  digest: string; network: 'testnet'; transactionHash: string; operationIndex: number;
  requestedAmount: string; asset: {type: 'native'} | {type: 'credit'; code: string; issuer: string};
  status: 'requested' | 'expired' | Decision; expiresAt: number;
}
export interface InboxPorts {
  session(): Session | null;
  sign(account: string, bytes: Uint8Array): Promise<string>;
  fetch: typeof fetch;
  now(): number;
  nonce(): string;
}
const hex = /^[0-9a-f]{64}$/;
export function consentBytes(domain: string, digest: string, decision: Decision, nonce: string): Uint8Array {
  if (!hex.test(digest) || !hex.test(nonce) || !['accept', 'decline'].includes(decision)) throw Error('Invalid decision');
  return new TextEncoder().encode('stellar-reclaim.recipient-consent.v1\nTest SDF Network ; September 2015\n' +
    JSON.stringify({domain, network: 'testnet', digest, decision, nonce}));
}
function valid(item: InboxItem): boolean {
  return !!item && item.network === 'testnet' && hex.test(item.digest) && hex.test(item.transactionHash) &&
    Number.isInteger(item.operationIndex) && item.operationIndex >= 0 && item.operationIndex < 100 &&
    typeof item.requestedAmount === 'string' && /^(?:0|[1-9]\d*)(?:\.\d{1,7})?$/.test(item.requestedAmount) &&
    Number.isSafeInteger(item.expiresAt) && ['requested', 'expired', 'accept', 'decline'].includes(item.status) &&
    !!item.asset && (item.asset.type === 'native' || (item.asset.type === 'credit' &&
      /^[A-Za-z0-9]{1,12}$/.test(item.asset.code) && /^G[A-Z2-7]{55}$/.test(item.asset.issuer)));
}
export class RecipientInbox {
  private generation = 0;
  private items: InboxItem[] = [];
  private owner: Session | null = null;
  private busy = false;
  private readonly domain: string;
  private readonly ports: InboxPorts;
  constructor(domain: string, ports: InboxPorts) {
    if (new URL(domain).origin !== domain) throw Error('Expected API origin');
    this.domain = domain;
    this.ports = ports;
  }
  private current(): Session {
    const s = this.ports.session();
    if (!s || s.network !== 'testnet' || !hex.test(s.token) ||
        !/^G[A-Z2-7]{55}$/.test(s.account) || !(s.expiresAt > this.ports.now())) throw Error('Authentication required');
    return {...s};
  }
  private same(s: Session): boolean {
    try { const c = this.current(); return c.account === s.account && c.token === s.token; }
    catch { return false; }
  }
  clear(): void { this.generation++; this.items = []; this.owner = null; }
  get snapshot(): InboxItem[] {
    if (!this.owner || !this.same(this.owner)) { this.clear(); return []; }
    return structuredClone(this.items);
  }
  private async call(s: Session, path: string, body?: object): Promise<unknown> {
    const response = await this.ports.fetch(this.domain + path, {
      method: body ? 'POST' : 'GET', headers: {Authorization: 'Bearer ' + s.token,
        ...(body ? {'Content-Type': 'application/json'} : {})},
      ...(body ? {body: JSON.stringify(body)} : {}), cache: 'no-store', redirect: 'error'
    });
    if (!response.ok) throw Error('Inbox request failed');
    return response.json();
  }
  async load(): Promise<InboxItem[]> {
    this.clear();
    const generation = this.generation, s = this.current();
    const result = await this.call(s, '/v2/inbox') as {requests: InboxItem[]};
    if (generation !== this.generation || !this.same(s)) return [];
    if (!Array.isArray(result.requests) || !result.requests.every(valid) ||
        new Set(result.requests.map(r => r.digest)).size !== result.requests.length) throw Error('Invalid inbox response');
    this.owner = s;
    this.items = structuredClone(result.requests);
    return this.snapshot;
  }
  async decide(digest: string, decision: Decision): Promise<void> {
    if (this.busy) throw Error('Decision in progress');
    const s = this.current(), generation = this.generation;
    const item = this.snapshot.find(r => r.digest === digest);
    if (!item || item.status !== 'requested' || item.expiresAt <= this.ports.now()) throw Error('Decision unavailable');
    this.busy = true;
    try {
      const nonce = this.ports.nonce();
      const signature = await this.ports.sign(s.account, consentBytes(this.domain, digest, decision, nonce));
      if (generation !== this.generation || !this.same(s) || item.expiresAt <= this.ports.now()) throw Error('Session or request changed');
      if (!/^(?:[a-fA-F0-9]{128}|[A-Za-z0-9+/]{86}==)$/.test(signature)) throw Error('Invalid signature');
      const receipt = await this.call(s, '/v2/decisions', {digest, decision, nonce, signature}) as
        {digest: string; status: string; requiresSeparatePayment: boolean; refundVerified: boolean};
      if (generation !== this.generation || !this.same(s)) return;
      if (receipt.digest !== digest || receipt.status !== decision ||
          receipt.requiresSeparatePayment !== true || receipt.refundVerified !== false) throw Error('Invalid decision receipt');
      this.items = this.items.map(r => r.digest === digest ? {...r, status: decision} : r);
    } finally { this.busy = false; }
  }
}
/** Caller must unmount or refresh on wallet/session changes. */
export function mountRecipientInbox(root: HTMLElement, inbox: RecipientInbox): () => void {
  let disposed = false;
  let pending = false;
  const doc = root.ownerDocument;
  const add = (parent: HTMLElement, tag: string, text: string) => {
    const el = doc.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  const render = (message = '', kind: 'status' | 'error' = 'status') => {
    if (disposed) return;
    root.replaceChildren();
    const heading = add(root, 'h2', 'Recipient inbox · Stellar Testnet');
    heading.id = 'authenticated-inbox-title';
    root.setAttribute('aria-labelledby', heading.id);
    add(root, 'p', 'Acceptance records consent only. It does not transfer funds or reverse a payment.');
    const status = add(root, 'p', message);
    status.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    status.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
    status.setAttribute('aria-atomic', 'true');
    status.setAttribute('tabindex', '-1');
    const items = inbox.snapshot;
    if (!items.length && !message) add(root, 'p', 'No recipient requests available.');
    items.forEach((item, index) => {
      const section = add(root, 'section', '');
      const label = add(section, 'h3', 'Request ' + (index + 1));
      label.id = 'inbox-request-' + index;
      const asset = item.asset.type === 'native' ? 'XLM' : item.asset.code + ' / ' + item.asset.issuer;
      const detail = add(section, 'p', item.transactionHash + ' · Operation ' + item.operationIndex +
        ' · ' + item.requestedAmount + ' ' + asset + ' · ' + item.status);
      detail.className = 'identifier';
      if (item.status !== 'requested') return;
      for (const decision of ['accept', 'decline'] as const) {
        const button = add(section, 'button', decision === 'accept' ? 'Accept (consent only)' : 'Decline') as HTMLButtonElement;
        button.type = 'button';
        button.disabled = pending;
        button.setAttribute('aria-describedby', label.id);
        button.setAttribute('aria-label', (decision === 'accept' ? 'Accept' : 'Decline') + ' request ' +
          (index + 1) + (decision === 'accept' ? ', consent only' : ''));
        button.onclick = async () => {
          if (disposed || pending) return;
          pending = true;
          render('Awaiting wallet signature…');
          try {
            await inbox.decide(item.digest, decision);
            if (disposed) return;
            pending = false;
            const next = render('Decision recorded. No funds transferred.');
            next?.focus();
          } catch {
            if (disposed) return;
            pending = false;
            const next = render('Decision not confirmed. Refresh before retrying.', 'error');
            next?.focus();
          }
        };
      }
    });
    return status;
  };
  render('Loading authenticated inbox…');
  void inbox.load().then(() => render(), () => render('Unable to load authenticated inbox.', 'error'));
  return () => { disposed = true; inbox.clear(); root.replaceChildren(); root.removeAttribute('aria-labelledby'); };
}
