import {Account,Asset,Networks,Operation,StrKey,TransactionBuilder} from '@stellar/stellar-sdk';
import {assertTransactionHash,formatStroops,parseStroops} from '../../core/src/index.ts';
import {StellarLedgerClient,LedgerError} from './client.ts';
import {normalizePayment,type Payment,type Asset as ReclaimAsset} from './normalize.ts';

export type UnsignedTestnetPayment=Readonly<{
  source:string;destination:string;sequence:string;amount:string;
  asset:ReclaimAsset;fee?:string
}>;
export type BuiltTestnetPayment=Readonly<{
  xdr:string;networkPassphrase:string;source:string;destination:string;amount:string;asset:ReclaimAsset
}>;
function classic(address:string):string {
  if(typeof address!=='string'||!StrKey.isValidEd25519PublicKey(address))
    throw new TypeError('Stellar SDK requires a classic G account');
  return address;
}
function asset(value:ReclaimAsset):Asset {
  if(!value||typeof value!=='object')throw new TypeError('Asset required');
  if(value.type==='native')return Asset.native();
  if(value.type!=='credit'||typeof value.code!=='string'||!/^[A-Za-z0-9]{1,12}$/.test(value.code))
    throw new TypeError('Invalid Stellar asset');
  return new Asset(value.code,classic(value.issuer));
}
/**
 * Builds unsigned, time-bounded Testnet payment XDR using the official Stellar SDK.
 * Never signs or submits. Only the owner wallet may authorize a separate transfer.
 */
export function buildUnsignedTestnetPayment(input:UnsignedTestnetPayment):BuiltTestnetPayment {
  const source=classic(input.source),destination=classic(input.destination);
  if(typeof input.sequence!=='string'||!/^(0|[1-9][0-9]{0,19})$/.test(input.sequence)||
    BigInt(input.sequence)>18446744073709551615n)throw new TypeError('Invalid account sequence');
  const amount=formatStroops(parseStroops(input.amount));
  const fee=input.fee??'100';
  if(!/^[1-9][0-9]{0,8}$/.test(fee))throw new TypeError('Invalid base fee');
  const operation=Operation.payment({destination,asset:asset(input.asset),amount});
  const xdr=new TransactionBuilder(new Account(source,input.sequence),{
    fee,networkPassphrase:Networks.TESTNET
  }).addOperation(operation).setTimeout(300).build().toXDR();
  return Object.freeze({xdr,networkPassphrase:Networks.TESTNET,source,destination,amount,asset:input.asset});
}
/** Hardened Horizon validation remains the source of truth for finalized evidence. */
export class StellarSdkTestnetAdapter {
  private readonly ledger:StellarLedgerClient;
  constructor(ledger:StellarLedgerClient=new StellarLedgerClient('testnet')) {
    this.ledger=ledger;
    if(ledger.network!=='testnet')throw new LedgerError('network_mismatch','Testnet-only adapter');
  }
  async payment(hash:string,operationIndex:number):Promise<Payment> {
    if(!Number.isSafeInteger(operationIndex)||operationIndex<0||operationIndex>99)throw new TypeError('Invalid operation index');
    const found=await this.ledger.lookup(assertTransactionHash(hash));
    return normalizePayment(found,operationIndex);
  }
  unsignedPayment(input:UnsignedTestnetPayment):BuiltTestnetPayment{return buildUnsignedTestnetPayment(input);}
}
