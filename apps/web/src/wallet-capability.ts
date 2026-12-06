/** Shared port: every wallet must prove account and Testnet on each signature. */
export interface BrowserSigningWallet {
  readonly account:string;
  assertCurrent():Promise<void>;
  sign(bytes:Uint8Array,signal?:AbortSignal):Promise<string>;
}
export type WalletCapabilities=Readonly<{messageSigning:boolean;testnet:boolean;accountBinding:boolean}>;
export const REQUIRED_RECOVERY_CAPABILITIES:WalletCapabilities=Object.freeze({
  messageSigning:true,testnet:true,accountBinding:true
});
