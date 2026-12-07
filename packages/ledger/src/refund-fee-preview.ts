import {Networks,TransactionBuilder,Transaction} from '@stellar/stellar-sdk';
import {parseStroops,formatStroops} from '../../core/src/index.ts';
import type {RefundPreview} from './refund-transaction.ts';
export interface ClassicFeePreview {
 network:'testnet';source:string;destination:string;sequence:string;amount:string;
 assetLabel:string;feeStroops:string;networkFeeXlm:string;remainingAmount:string;
 expiresAt:string;operationCount:1;sorobanSimulation:false;
}
export function inspectClassicRefund(preview:RefundPreview,now=Math.floor(Date.now()/1000)):ClassicFeePreview{
 if(!Number.isSafeInteger(now)||now<=0||preview.networkPassphrase!==Networks.TESTNET)
  throw new TypeError('Invalid network or clock');
 const tx=TransactionBuilder.fromXDR(preview.xdr,Networks.TESTNET);
 if(!(tx instanceof Transaction))throw new TypeError('Only classic transaction envelopes supported');
 if(tx.signatures.length||tx.operations.length!==1||tx.operations[0]?.type!=='payment'||
    tx.source!==preview.source||tx.operations[0].destination!==preview.destination||
    formatStroops(parseStroops(tx.operations[0].amount))!==preview.amount)throw new TypeError('Unexpected transaction operations');
 const seq=BigInt(preview.sequence);
 if(tx.sequence!==preview.sequence||seq<1n||tx.fee!==preview.feeStroops)
  throw new TypeError('Transaction sequence/fee mismatch');
 const max=tx.timeBounds?.maxTime;
 if(!max||!/^\d+$/.test(max)||BigInt(max)<=BigInt(now)||BigInt(max)>BigInt(now+300))
  throw new TypeError('Expired or invalid time-bound refund');
 const op=tx.operations[0];
 const issuer=op.asset.getIssuer();
 const label=issuer?op.asset.getCode()+':'+issuer:'XLM';
 if(formatStroops(parseStroops(op.amount))!==preview.amount)throw new TypeError('Amount mismatch');
 return Object.freeze({network:'testnet',source:tx.source,destination:op.destination,sequence:tx.sequence,
  amount:op.amount,assetLabel:label,feeStroops:tx.fee,networkFeeXlm:formatStroops(BigInt(tx.fee)),
  remainingAmount:preview.remainingAmount,expiresAt:max,operationCount:1,sorobanSimulation:false});
}
