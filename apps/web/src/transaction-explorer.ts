export type Asset = {type: 'native'} | {type: 'credit'; code: string; issuer: string};
export interface Operation {
  index: number;
  type: string;
  successful: boolean;
  amount?: string;
  asset?: Asset;
}
export interface Transaction { hash: string; successful: boolean; operations: readonly Operation[] }
export interface Page { transactions: readonly Transaction[]; next: string | null }
export interface TransactionPort { load(cursor: string | null, signal: AbortSignal): Promise<Page> }
export interface Selection { network: 'testnet'; transactionHash: string; operationIndex: number; amount: string; asset: Asset }

export function eligible(tx: Transaction, op: Operation): boolean {
  const a = op.asset;
  return tx.successful === true && op.successful === true && op.type === 'payment' &&
    /^[a-f0-9]{64}$/.test(tx.hash) && Number.isSafeInteger(op.index) && op.index >= 0 &&
    tx.operations.filter(item => item.index === op.index).length === 1 &&
    typeof op.amount === 'string' && /^(?:0|[1-9]\d{0,11})(?:\.\d{1,7})?$/.test(op.amount) &&
    (() => {
      const [whole, fraction = ''] = op.amount!.split('.');
      const stroops = BigInt(whole!) * 10000000n + BigInt(fraction.padEnd(7, '0'));
      return stroops > 0n && stroops <= 9223372036854775807n;
    })() && !!a && (a.type === 'native' || (a.type === 'credit' &&
      /^[A-Za-z0-9]{1,12}$/.test(a.code) && /^G[A-Z2-7]{55}$/.test(a.issuer)));
}

export function selectPayment(tx: Transaction, index: number): Selection | null {
  const op = tx.operations.find(item => item.index === index);
  if (!op || !eligible(tx, op)) return null;
  return {network: 'testnet', transactionHash: tx.hash, operationIndex: index,
    amount: op.amount!, asset: {...op.asset!}};
}

/** Standalone read-only picker. The injected port must provide normalized Testnet data. */
export function mountTransactionExplorer(root: HTMLElement, port: TransactionPort,
  onSelect: (selection: Selection | null) => void): () => void {
  let controller: AbortController | undefined;
  let disposed = false;
  let history: (string | null)[] = [null];
  const add = (parent: HTMLElement, tag: string, text: string) => {
    const el = root.ownerDocument.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  async function load(target: (string | null)[]) {
    if (disposed) return;
    controller?.abort();
    const request = new AbortController();
    controller = request;
    onSelect(null);
    root.replaceChildren();
    add(root, 'h2', 'Transaction explorer');
    add(root, 'p', 'Testnet · Read-only selection. No payment is sent or reversed.');
    const status = add(root, 'p', 'Loading transactions…');
    status.setAttribute('role', 'status');
    try {
      const page = await port.load(target[target.length - 1]!, request.signal);
      if (disposed || request.signal.aborted) return;
      history = target;
      status.textContent = page.transactions.length ? 'Select a supported payment operation.' : 'No transactions.';
      for (const tx of page.transactions) {
        const section = add(root, 'section', '');
        add(section, 'h3', tx.hash);
        for (const op of tx.operations) {
          const row = add(section, 'div', '');
          const asset = op.asset;
          add(row, 'p', 'Operation ' + op.index + ' · ' + op.type + ' · ' +
            (op.amount ?? 'Amount unavailable') + ' ' +
            (asset?.type === 'native' ? 'XLM (native)' : asset?.type === 'credit' ?
              asset.code + ' · Issuer: ' + asset.issuer : 'Asset unavailable'));
          const button = add(row, 'button', 'Select operation ' + op.index) as HTMLButtonElement;
          button.type = 'button';
          button.disabled = !eligible(tx, op);
          if (button.disabled) add(row, 'p', 'Unsupported or invalid payment');
          button.onclick = () => {
            if (disposed || request.signal.aborted) return;
            const selection = selectPayment(tx, op.index);
            if (selection) {
              status.textContent = 'Selected ' + tx.hash + ' · Operation ' + op.index;
              onSelect(selection);
            }
          };
        }
      }
      const prev = add(root, 'button', 'Previous') as HTMLButtonElement;
      prev.type = 'button';
      prev.disabled = history.length === 1;
      prev.onclick = () => { if (!request.signal.aborted && history.length > 1) void load(history.slice(0, -1)); };
      const next = add(root, 'button', 'Next') as HTMLButtonElement;
      next.type = 'button';
      const cursor = page.next;
      next.disabled = !cursor || history.includes(cursor);
      next.onclick = () => { if (!request.signal.aborted && cursor && !history.includes(cursor)) void load([...history, cursor]); };
    } catch {
      if (disposed || request.signal.aborted) return;
      status.textContent = 'Unable to load transactions.';
      const retry = add(root, 'button', 'Retry') as HTMLButtonElement;
      retry.type = 'button';
      retry.onclick = () => { if (!request.signal.aborted) void load(target); };
    }
  }
  void load(history);
  return () => { disposed = true; controller?.abort(); root.replaceChildren(); onSelect(null); };
}
