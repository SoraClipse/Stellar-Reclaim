import {Asset,StrKey} from '@stellar/stellar-sdk';
import {formatStroops,parseStroops} from '../../core/src/index.ts';
import type {Asset as ReclaimAsset} from './normalize.ts';
export interface Trustline {asset_type:string;asset_code?:string;asset_issuer?:string;balance:string;limit:string;is_authorized?:boolean;is_authorized_to_maintain_liabilities?:boolean}
export interface AccountBalances {account_id:string;balances:Trustline[]}
function account(v:string):string {if(typeof v!=='string'||!StrKey.isValidEd25519PublicKey(v))throw new TypeError('Classic G account required');return v;}
export function validateRefundAsset(expected:ReclaimAsset,actual:ReclaimAsset):ReclaimAsset{
 if(!expected||!actual||expected.type!==actual.type)throw new TypeError('Refund asset mismatch');
 if(expected.type==='native')return {type:'native'};
 if(actual.type!=='credit'||expected.code!==actual.code||expected.issuer!==actual.issuer)
  throw new TypeError('Asset issuer/code mismatch');
 new Asset(expected.code,account(expected.issuer));return {...expected};
}
/** The sender must have the issued balance and the receiver must have authorized capacity.
 * A direct issuer destination is allowed without a receiving trustline.
 * Values must be from freshly verified Testnet Horizon account snapshots.
 */
export function validateRefundTrustlines(input:{source:string;destination:string;asset:ReclaimAsset;amount:string;sourceAccount:AccountBalances;destinationAccount:AccountBalances}):void{
 const source=account(input.source),destination=account(input.destination);
 if(input.sourceAccount.account_id!==source||input.destinationAccount.account_id!==destination)
  throw new TypeError('Trustline account identity mismatch');
 if(input.asset.type==='native'){formatStroops(parseStroops(input.amount));return;}
 const asset=validateRefundAsset(input.asset,input.asset);
 const amount=parseStroops(input.amount),issuer=account(asset.type==='credit'?asset.issuer:'');
 const code=asset.type==='credit'?asset.code:'';
 const line=(data:AccountBalances)=>{
  const rows=data.balances.filter(row=>row.asset_code===code&&row.asset_issuer===issuer&&row.asset_type!=='native');
  if(rows.length!==1)throw new TypeError('Missing or ambiguous issued asset trustline');
  const r=rows[0]!;
  if(r.is_authorized!==true)throw new TypeError('Trustline is not authorized');
  return {balance:parseAmount(r.balance),limit:parseAmount(r.limit)};
 };
 if(source!==issuer&&line(input.sourceAccount).balance<amount)throw new TypeError('Insufficient issued asset balance');
 if(destination!==issuer){const dest=line(input.destinationAccount);if(dest.limit-dest.balance<amount)throw new TypeError('Receiver trustline limit exceeded');}
}
function parseAmount(value:string):bigint{
 if(value==='0')return 0n;
 return parseStroops(value);
}
