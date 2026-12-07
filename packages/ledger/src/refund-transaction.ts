import {Networks,TransactionBuilder,Transaction,Account,Asset,Operation,Memo,StrKey} from '@stellar/stellar-sdk';
import {parseStroops,formatStroops} from '../../core/src/index.ts';
import type {Asset as ReclaimAsset} from './normalize.ts';
import {validateRefundAsset,validateRefundTrustlines,type AccountBalances} from './issued-asset-guards.ts';
export interface RefundIntent {
 network:'testnet';digest:string;source:string;destination:string;sequence:string;
 requestedAmount:string;verifiedRefundedStroops:string;amount:string;
 asset:ReclaimAsset;originalAsset:ReclaimAsset;
 feeStroops:string;sourceAccount:AccountBalances;destinationAccount:AccountBalances;
}
export interface RefundPreview {xdr:string;networkPassphrase:string;source:string;destination:string;asset:ReclaimAsset;amount:string;remainingAmount:string;feeStroops:string;feeXlm:string;sequence:string;operationCount:1;requiresExplicitApproval:true;signatures:0}
const HASH=/^[0-9a-f]{64}$/;
const U64=18446744073709551615n;
function classic(a:string):string{if(typeof a!=='string'||!StrKey.isValidEd25519PublicKey(a))throw new TypeError('Classic Stellar account required');return a;}
export function prepareVoluntaryRefund(input:RefundIntent):RefundPreview{
 if(!input||input.network!=='testnet'||typeof input.digest!=='string'||!HASH.test(input.digest))
  throw new TypeError('Only hash-bound Testnet recovery is supported');
 const source=classic(input.source),destination=classic(input.destination);
 if(source===destination)throw new TypeError('Refund requires distinct accounts');
 if(typeof input.sequence!=='string'||!/^(0|[1-9][0-9]{0,19})$/.test(input.sequence)||BigInt(input.sequence)>U64)
  throw new TypeError('Invalid sequence');
 if(typeof input.feeStroops!=='string'||!/^[1-9][0-9]{0,8}$/.test(input.feeStroops))
  throw new TypeError('Invalid network fee');
 const asset=validateRefundAsset(input.originalAsset,input.asset);
 const requested=parseStroops(input.requestedAmount);
 if(typeof input.verifiedRefundedStroops!=='string'||!/^(0|[1-9][0-9]*)$/.test(input.verifiedRefundedStroops))
  throw new TypeError('Invalid existing settlement');
 const credited=BigInt(input.verifiedRefundedStroops);
 if(credited>=requested)throw new TypeError('No unrefunded amount remains');
 const remaining=requested-credited,chosen=parseStroops(input.amount);
 if(chosen>remaining)throw new TypeError('Amount exceeds verified remaining balance');
 const amount=formatStroops(chosen);
 validateRefundTrustlines({source,destination,asset,amount,sourceAccount:input.sourceAccount,destinationAccount:input.destinationAccount});
 const sdkAsset=asset.type==='native'?Asset.native():new Asset(asset.code,asset.issuer);
 const tx=new TransactionBuilder(new Account(source,input.sequence),{fee:input.feeStroops,networkPassphrase:Networks.TESTNET})
  .addOperation(Operation.payment({destination,asset:sdkAsset,amount}))
  .addMemo(Memo.hash(Buffer.from(input.digest,'hex'))).setTimeout(300).build();
 return Object.freeze({xdr:tx.toXDR(),networkPassphrase:Networks.TESTNET,source,destination,asset,
  amount,remainingAmount:formatStroops(remaining),feeStroops:input.feeStroops,
  feeXlm:formatStroops(BigInt(input.feeStroops)),sequence:tx.sequence,operationCount:1,
  requiresExplicitApproval:true as const,signatures:0 as const});
}
/** Extension signing belongs to the user's wallet, and is never done on a server. */
export interface RefundSigningPort {
 assertCurrent():Promise<void>;
 reviewAndSign(xdr:string,networkPassphrase:string,signal?:AbortSignal):Promise<string>;
}
export async function approveVoluntaryRefund(preview:RefundPreview,approved:boolean,wallet:RefundSigningPort,signal?:AbortSignal):Promise<string>{
 if(approved!==true)throw new TypeError('Recipient must explicitly approve the exact refund preview');
 if(signal?.aborted)throw new TypeError('Signing cancelled');
 if(preview.networkPassphrase!==Networks.TESTNET||preview.operationCount!==1||preview.signatures!==0)
  throw new TypeError('Refuse invalid signing preview');
 const tx=TransactionBuilder.fromXDR(preview.xdr,Networks.TESTNET);
 if(!(tx instanceof Transaction))throw new TypeError('Fee bump refund unsupported');
 if(tx.signatures.length!==0||tx.operations.length!==1||tx.operations[0]?.type!=='payment'||
    tx.source!==preview.source||tx.operations[0].destination!==preview.destination||
    formatStroops(parseStroops(tx.operations[0].amount))!==preview.amount)throw new TypeError('Refund XDR does not match preview');
 await wallet.assertCurrent();
 if(signal?.aborted)throw new TypeError('Signing cancelled');
 const signed=await wallet.reviewAndSign(preview.xdr,Networks.TESTNET,signal);
 if(signal?.aborted)throw new TypeError('Signing cancelled');
 if(typeof signed!=='string'||signed.length>32768||signed.length<10)throw new TypeError('Invalid signed envelope');
 return signed;
}
