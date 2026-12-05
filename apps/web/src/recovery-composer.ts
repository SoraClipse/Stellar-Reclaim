import {canonicalizeRecoveryRequest, requestSigningBytes, type RecoveryRequest} from '../../../packages/protocol/src/request.ts';
import {formatStroops, parseStroops} from '../../../packages/core/src/index.ts';
import type {Payment} from '../../../packages/ledger/src/normalize.ts';

export interface ComposerPorts {
  lookup(hash: string, index: number): Promise<Payment>;
  sign(account: string, bytes: Uint8Array): Promise<string>;
  submit(request: RecoveryRequest, signature: string): Promise<{digest: string}>;
  now(): number;
  nonce(): string;
}
export interface ComposerInput {
  account: string;
  hash: string;
  index: number;
  amount: string;
  expiresAt: number;
}
export class RecoveryComposer {
  private readonly ports: ComposerPorts;
  private readonly domain: string;
  private pending = false;
  private prepared: RecoveryRequest | null = null;
  private readonly submitted = new Set<string>();
  constructor(domain: string, ports: ComposerPorts) {
    this.domain = domain;
    this.ports = ports;
  }
  private key(request: RecoveryRequest): string {
    return request.network + ':' + request.transactionHash + ':' + request.operationIndex;
  }
  async preview(input: ComposerInput): Promise<RecoveryRequest> {
    if (this.pending) throw Error('Composer busy');
    this.prepared = null;
    this.pending = true;
    try {
      const {account, hash, index, amount, expiresAt} = input;
      if (!/^[0-9a-f]{64}$/.test(hash) || !Number.isSafeInteger(index) ||
          index < 0 || index >= 100 || !account.startsWith('G')) throw Error('Invalid payment reference');
      const payment = await this.ports.lookup(hash, index);
      if (payment.network !== 'testnet' || payment.type !== 'payment' ||
          payment.transactionHash !== hash || payment.operationIndex !== index ||
          payment.source !== account) throw Error('Payment does not match selected account');
      const {request} = canonicalizeRecoveryRequest({
        version: 1, domain: this.domain, network: 'testnet', transactionHash: hash,
        operationIndex: index, originalSender: account, recipient: payment.destination,
        asset: payment.asset, originalAmount: payment.amount,
        requestedAmount: formatStroops(parseStroops(amount)), returnDestination: account,
        nonce: this.ports.nonce(), issuedAt: this.ports.now(), expiresAt
      });
      if (this.submitted.has(this.key(request))) throw Error('Duplicate recovery request');
      this.prepared = request;
      return structuredClone(request);
    } finally { this.pending = false; }
  }
  async confirm(account: string): Promise<{digest: string}> {
    if (this.pending || !this.prepared) throw Error('Preview required or composer busy');
    const request = this.prepared;
    if (request.originalSender !== account || this.ports.now() >= request.expiresAt ||
        this.submitted.has(this.key(request))) throw Error('Invalid or expired preview');
    this.pending = true;
    try {
      const signature = await this.ports.sign(account, requestSigningBytes(request));
      if (typeof signature !== 'string' || !/^(?:[a-fA-F0-9]{128}|[A-Za-z0-9+/]{86}==)$/.test(signature))
        throw Error('Invalid wallet signature');
      if (this.ports.now() >= request.expiresAt) throw Error('Request expired during signing');
      const result = await this.ports.submit(structuredClone(request), signature);
      if (!/^[0-9a-f]{64}$/.test(result.digest)) throw Error('Invalid API receipt');
      this.submitted.add(this.key(request));
      this.prepared = null;
      return result;
    } finally { this.pending = false; }
  }
}

/** Render the exact reviewed fields without interpreting untrusted HTML. */
export function renderRecoveryPreview(root: HTMLElement, request: RecoveryRequest): void {
  root.replaceChildren();
  const fields = [
    'Stellar Testnet', 'Transaction: ' + request.transactionHash,
    'Operation: ' + request.operationIndex, 'Sender: ' + request.originalSender,
    'Recipient: ' + request.recipient, 'Asset: ' + (request.asset.type === 'native'
      ? 'XLM' : request.asset.code + ' / ' + request.asset.issuer),
    'Original amount: ' + request.originalAmount, 'Requested amount: ' + request.requestedAmount,
    'Return destination: ' + request.returnDestination, 'Expires: ' + new Date(request.expiresAt * 1000).toISOString(),
    'Returns are voluntary. Signing does not send funds or reverse a payment.'
  ];
  for (const value of fields) {
    const line = root.ownerDocument.createElement('p');
    line.textContent = value;
    root.append(line);
  }
}
