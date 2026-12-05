import {advanceRecovery, initialRecovery, type RecoveryEvent, type RecoveryState} from '../../../packages/core/src/state-machine.ts';
import {assertAccount, formatStroops} from '../../../packages/core/src/index.ts';

export type HistoryEntry = {
  sender: string;
  network: 'testnet';
  id: string;
  amountStroops: string;
  createdAt: number;
  expiresAt: number;
  events: RecoveryEvent[];
};
export interface HistoryPort {
  page(session: string, cursor: string | null, signal: AbortSignal): Promise<{
    entries: HistoryEntry[]; nextCursor: string | null;
  }>;
}
export type HistoryRow = {state: RecoveryState; requested: string; refunded: string; remaining: string};
const decimal = (value: bigint): string => value === 0n ? '0' : formatStroops(value);
export function historyRow(entry: HistoryEntry, account: string, now: number): HistoryRow {
  if (entry.sender !== account || entry.network !== 'testnet') throw Error('History scope mismatch');
  let state = initialRecovery(entry.id, entry.amountStroops, entry.createdAt, entry.expiresAt);
  if (!Number.isSafeInteger(now) || now < entry.createdAt) throw Error('Invalid history clock');
  for (const event of entry.events) {
    if (event.at > now || (event.operationKey && !event.operationKey.startsWith('testnet:')))
      throw Error('Invalid history event scope');
    state = advanceRecovery(state, event);
  }
  if (now >= state.expiresAt && (state.status === 'requested' || state.status === 'viewed')) {
    state = {...state, status: 'expired'};
  }
  const total = BigInt(state.amountStroops), paid = BigInt(state.refundedStroops);
  return {state, requested: decimal(total), refunded: decimal(paid), remaining: decimal(total - paid)};
}
export class RecoveryHistory {
  private readonly port: HistoryPort;
  private readonly now: () => number;
  private account = '';
  private session = '';
  private cursor: string | null = null;
  private done = false;
  private controller: AbortController | null = null;
  private rows: HistoryRow[] = [];
  private cursors = new Set<string>();
  constructor(port: HistoryPort, now: () => number) {
    this.port = port;
    this.now = now;
  }
  connect(account: string, session: string): void {
    this.disconnect();
    assertAccount(account);
    if (!account.startsWith('G') || !session.trim()) throw Error('Authenticated classic account required');
    this.account = account;
    this.session = session;
  }
  disconnect(): void {
    this.controller?.abort();
    this.controller = null;
    this.account = '';
    this.session = '';
    this.cursor = null;
    this.done = false;
    this.rows = [];
    this.cursors.clear();
  }
  snapshot(): HistoryRow[] { return structuredClone(this.rows); }
  async next(): Promise<HistoryRow[]> {
    if (!this.session) throw Error('Authentication required');
    if (this.controller) throw Error('History loading');
    if (this.done) return this.snapshot();
    const controller = new AbortController();
    this.controller = controller;
    try {
      const page = await this.port.page(this.session, this.cursor, controller.signal);
      if (controller.signal.aborted || this.controller !== controller) throw Error('History session changed');
      if (page.entries.length > 100 || (page.nextCursor !== null &&
          (!page.nextCursor || this.cursors.has(page.nextCursor)))) throw Error('Invalid pagination');
      const ids = new Set(this.rows.map(row => row.state.id));
      const rows = page.entries.map(entry => {
        const row = historyRow(entry, this.account, this.now());
        if (ids.has(row.state.id)) throw Error('Duplicate history entry');
        ids.add(row.state.id);
        return row;
      });
      this.rows.push(...rows);
      this.cursor = page.nextCursor;
      this.done = this.cursor === null;
      if (this.cursor !== null) this.cursors.add(this.cursor);
      return this.snapshot();
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }
}
export function renderHistory(root: HTMLElement, rows: readonly HistoryRow[]): void {
  root.replaceChildren();
  const doc = root.ownerDocument;
  for (const row of rows) {
    const section = doc.createElement('section');
    const heading = doc.createElement('h3');
    heading.textContent = row.state.id + ' — ' + row.state.status.replaceAll('_', ' ');
    section.append(heading);
    const amounts = doc.createElement('p');
    amounts.textContent = 'Requested: ' + row.requested + ' | Verified returned: ' + row.refunded + ' | Remaining: ' + row.remaining;
    section.append(amounts);
    const timeline = doc.createElement('ol');
    const add = (label: string, at: number) => {
      const item = doc.createElement('li');
      item.textContent = label + ' — ' + new Date(at * 1000).toISOString();
      timeline.append(item);
    };
    add('Requested', row.state.createdAt);
    for (const event of row.state.history) add(event.action === 'refund' ? 'Verified return' : event.action.replaceAll('_', ' '), event.at);
    if (row.state.status === 'expired' && !row.state.history.some(event => event.action === 'expire'))
      add('Expired', row.state.expiresAt);
    section.append(timeline);
    root.append(section);
  }
}
