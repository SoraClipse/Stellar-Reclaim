import test from 'node:test';
import assert from 'node:assert/strict';
import {TransactionBuilder,Networks,StrKey} from '@stellar/stellar-sdk';
import {prepareVoluntaryRefund,approveVoluntaryRefund} from '../src/refund-transaction.ts';
import {inspectClassicRefund} from '../src/refund-fee-preview.ts';
import {validateRefundAsset,validateRefundTrustlines} from '../src/issued-asset-guards.ts';
const A='GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B='GBQGQGB7PX6IMZJB2JJXO7DBKYQIDPJ62GCJK3WIC5OSEXPXWRSTSUCU';
const digest='a'.repeat(64);
const line=(balance,limit='100',issuer=A)=>({asset_type:'credit_alphanum4',asset_code:'USD',asset_issuer:issuer,balance,limit,is_authorized:true});
const balances=(id,rows=[])=>({account_id:id,balances:rows});
const native=()=>({network:'testnet',digest,source:B,destination:A,sequence:'5',
 requestedAmount:'5',verifiedRefundedStroops:'20000000',amount:'3',asset:{type:'native'},originalAsset:{type:'native'},
 feeStroops:'100',sourceAccount:balances(B),destinationAccount:balances(A)});
test('unsigned refund is exact, memo-bound and wallet approval is required',async()=>{
 const preview=prepareVoluntaryRefund(native());
 assert.equal(preview.remainingAmount,'3');assert.equal(preview.feeStroops,'100');
 assert.equal(preview.networkPassphrase,Networks.TESTNET);
 const tx=TransactionBuilder.fromXDR(preview.xdr,Networks.TESTNET);
 assert.equal(tx.signatures.length,0);assert.equal(tx.operations[0].type,'payment');
 assert.equal(tx.operations[0].destination,A);assert.equal(tx.operations[0].amount,'3.0000000');
 assert.equal(tx.memo.type,'hash');
 const signing={assertCurrent:async()=>{},reviewAndSign:async(xdr,network)=>{assert.equal(xdr,preview.xdr);assert.equal(network,Networks.TESTNET);return 'signed-wallet-envelope';}};
 await assert.rejects(approveVoluntaryRefund(preview,false,signing),/explicitly approve/);
 assert.equal(await approveVoluntaryRefund(preview,true,signing),'signed-wallet-envelope');
 const shown=inspectClassicRefund(preview);
 assert.equal(shown.networkFeeXlm,'0.00001');assert.equal(shown.operationCount,1);assert.equal(shown.sorobanSimulation,false);
 assert.equal(shown.assetLabel,'XLM');assert.equal(shown.remainingAmount,'3');
});
test('invalid network, sequence, amount, issuer or trustline fail closed',()=>{
 assert.throws(()=>prepareVoluntaryRefund({...native(),network:'public'}));
 assert.throws(()=>prepareVoluntaryRefund({...native(),amount:'3.0000001'}),/exceeds/);
 assert.throws(()=>prepareVoluntaryRefund({...native(),source:A,destination:A}));
 assert.throws(()=>prepareVoluntaryRefund({...native(),feeStroops:'0'}));
 assert.throws(()=>validateRefundAsset({type:'credit',code:'USD',issuer:A},{type:'credit',code:'USD',issuer:B}),/mismatch/);
 const asset={type:'credit',code:'USD',issuer:A};
 const issued={...native(),asset,originalAsset:asset,sourceAccount:balances(B,[line('4')]),destinationAccount:balances(A)};
 assert.equal(TransactionBuilder.fromXDR(prepareVoluntaryRefund(issued).xdr,Networks.TESTNET).operations[0].asset.getIssuer(),A);
 assert.throws(()=>prepareVoluntaryRefund({...issued,sourceAccount:balances(B,[line('1')])}),/Insufficient/);
 assert.throws(()=>prepareVoluntaryRefund({...issued,sourceAccount:balances(B,[{...line('4'),is_authorized:false}])}),/authorized/);
 assert.throws(()=>prepareVoluntaryRefund({...issued,sourceAccount:balances(B,[line('4', '100',B)])}),/trustline/);
 assert.throws(()=>prepareVoluntaryRefund({...issued,destination:B}),/distinct/);
 assert.throws(()=>prepareVoluntaryRefund({...issued,sourceAccount:balances(A,[line('4')])}),/identity/);
});
