import type {TransactionPort} from './transaction-explorer.ts';
/** Synthetic data only; never evidence of ledger activity. */
export const fixturePort: TransactionPort = {
  async load(cursor, signal) {
    if (signal.aborted) throw Error('Aborted');
    if (cursor === null) return {next: 'second', transactions: [{
      hash: 'a'.repeat(64), successful: true, operations: [
        {index: 0, type: 'payment', successful: true, amount: '0.0000001', asset: {type: 'native'}},
        {index: 1, type: 'manage_offer', successful: true}
      ]
    }]};
    if (cursor === 'second') return {next: null, transactions: [{
      hash: 'b'.repeat(64), successful: true, operations: [
        {index: 2, type: 'payment', successful: true, amount: '123456789.1234567',
          asset: {type: 'credit', code: 'USD', issuer: 'G' + 'A'.repeat(55)}}
      ]
    }]};
    throw Error('Unknown fixture cursor');
  }
};
