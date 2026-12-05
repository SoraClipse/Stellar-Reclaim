/**
 * Standalone, read-only wallet dashboard. Its injected port is intentionally not
 * connected to a wallet or Horizon; callers must supply authenticated data.
 */
export type WalletNetwork = 'testnet';
export type DashboardState = 'disconnected' | 'loading' | 'ready' | 'error';
export type RecoveryStatus = 'requested' | 'accepted' | 'declined' | 'returned' | 'expired';

export interface AssetBalance {
  asset: string;
  amount: string;
}
export interface RecoverySummary {
  id: string;
  status: RecoveryStatus;
  asset: string;
  amount: string;
}
export interface AccountSummary {
  account: string;
  network: WalletNetwork;
  balances: readonly AssetBalance[];
  recoveries: readonly RecoverySummary[];
}
export interface AccountSummaryPort {
  load(account: string, signal: AbortSignal): Promise<AccountSummary>;
}
export interface WalletDashboardSnapshot {
  state: DashboardState;
  account: string | null;
  network: WalletNetwork;
  summary: AccountSummary | null;
  error: string | null;
}

const EMPTY = Object.freeze({state: 'disconnected', account: null, network: 'testnet',
  summary: null, error: null}) satisfies WalletDashboardSnapshot;

function validAccount(account: string): boolean {
  return /^G[A-Z2-7]{55}$/.test(account);
}
function validAmount(value: string): boolean {
  return typeof value === 'string' && /^(?:0|[1-9]\d*)(?:\.\d{1,7})?$/.test(value);
}
function validateSummary(summary: AccountSummary, account: string): AccountSummary {
  if (!summary || summary.account !== account || summary.network !== 'testnet' ||
      !Array.isArray(summary.balances) || !Array.isArray(summary.recoveries)) {
    throw Error('Invalid wallet summary for selected Testnet account');
  }
  if (!summary.balances.every(item => typeof item.asset === 'string' &&
      item.asset.length > 0 && validAmount(item.amount))) {
    throw Error('Invalid asset balance');
  }
  const allowed: readonly string[] = ['requested', 'accepted', 'declined', 'returned', 'expired'];
  if (!summary.recoveries.every(item => typeof item.id === 'string' &&
      item.id.length > 0 && allowed.includes(item.status) &&
      typeof item.asset === 'string' && item.asset.length > 0 && validAmount(item.amount))) {
    throw Error('Invalid recovery summary');
  }
  return {
    account, network: 'testnet',
    balances: summary.balances.map(item => ({asset: item.asset, amount: item.amount})),
    recoveries: summary.recoveries.map(item => ({
      id: item.id, status: item.status, asset: item.asset, amount: item.amount
    }))
  };
}

/** All previous account data is cleared before a new load begins. */
export class WalletDashboard {
  private current: WalletDashboardSnapshot = {...EMPTY};
  private controller: AbortController | null = null;
  private generation = 0;
  private readonly port: AccountSummaryPort;
  constructor(port: AccountSummaryPort) { this.port = port; }
  get snapshot(): WalletDashboardSnapshot {
    const s = this.current;
    return {...s, summary: s.summary ? {
      ...s.summary, balances: s.summary.balances.map(item => ({...item})),
      recoveries: s.summary.recoveries.map(item => ({...item}))
    } : null};
  }
  disconnect(): WalletDashboardSnapshot {
    this.generation++;
    this.controller?.abort();
    this.controller = null;
    this.current = {...EMPTY};
    return this.snapshot;
  }
  async selectAccount(account: string | null): Promise<WalletDashboardSnapshot> {
    const generation = ++this.generation;
    this.controller?.abort();
    this.controller = null;
    this.current = {...EMPTY};
    if (account === null) return this.snapshot;
    if (!validAccount(account)) {
      this.current = {...EMPTY, state: 'error', error: 'Invalid Stellar account'};
      return this.snapshot;
    }
    const controller = new AbortController();
    this.controller = controller;
    this.current = {state: 'loading', account, network: 'testnet', summary: null, error: null};
    try {
      const summary = validateSummary(await this.port.load(account, controller.signal), account);
      if (generation !== this.generation || controller.signal.aborted) return this.snapshot;
      this.current = {state: 'ready', account, network: 'testnet', summary, error: null};
    } catch {
      if (generation !== this.generation || controller.signal.aborted) return this.snapshot;
      this.current = {state: 'error', account, network: 'testnet',
        summary: null, error: 'Unable to load wallet dashboard'};
    } finally {
      if (generation === this.generation) this.controller = null;
    }
    return this.snapshot;
  }
}

/** Render a read-only dashboard into a caller-provided element without HTML injection. */
export function renderWalletDashboard(root: HTMLElement, snapshot: WalletDashboardSnapshot): void {
  root.replaceChildren();
  const add = (parent: HTMLElement, tag: string, value: string): HTMLElement => {
    const element = document.createElement(tag);
    element.textContent = value;
    parent.append(element);
    return element;
  };
  add(root, 'h2', 'Wallet dashboard');
  add(root, 'p', 'Stellar Testnet · Read-only preview');
  if (snapshot.state === 'disconnected') {
    add(root, 'p', 'Connect a wallet to view its dashboard.');
    return;
  }
  if (snapshot.state === 'loading') {
    add(root, 'p', 'Loading account summary…');
    return;
  }
  if (snapshot.state === 'error') {
    add(root, 'p', snapshot.error ?? 'Unable to load wallet dashboard');
    return;
  }
  const summary = snapshot.summary;
  if (!summary || summary.account !== snapshot.account || summary.network !== 'testnet') {
    add(root, 'p', 'Account summary unavailable.');
    return;
  }
  add(root, 'p', 'Account: ' + summary.account);
  add(root, 'h3', 'Balances');
  if (!summary.balances.length) add(root, 'p', 'No balance data available.');
  for (const balance of summary.balances) add(root, 'p', balance.asset + ': ' + balance.amount);
  add(root, 'h3', 'Recovery requests');
  if (!summary.recoveries.length) add(root, 'p', 'No recovery summaries available.');
  for (const recovery of summary.recoveries) {
    add(root, 'p', recovery.id + ': ' + recovery.status + ' · ' +
      recovery.amount + ' ' + recovery.asset);
  }
  add(root, 'p', 'Requests are voluntary. Acceptance does not send or reverse funds.');
}
