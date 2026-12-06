import {BrowserWalletError,decodeClassicAccount,verifyWalletSignature,TESTNET_PASSPHRASE} from './freighter-client.ts';
import type {BrowserSigningWallet} from './wallet-capability.ts';

/** Cactus Link documented window.stellar interface, injected rather than bundled. */
export interface CactusLinkApi {
  getAddress():Promise<{publicKey:string}>;
  getNetwork():Promise<{network:string;networkPassphrase:string}>;
  signMessage(input:{message:string;opts:{address:string;networkPassphrase:string}}):Promise<{signedMessage:string;signerAddress?:string}>;
}
declare global {interface Window {stellar?:CactusLinkApi}}

/** No signing is offered unless the provider exposes all three capabilities. */
export function supportsCactusLink(api:unknown):api is CactusLinkApi {
  if(!api||typeof api!=='object')return false;
  const provider=api as Record<string,unknown>;
  return ['getAddress','getNetwork','signMessage'].every(key=>typeof provider[key]==='function');
}
export class CactusLinkWallet implements BrowserSigningWallet {
  readonly account:string;
  private readonly provider:CactusLinkApi;
  private constructor(provider:CactusLinkApi,account:string){this.provider=provider;this.account=account;}
  static async connect(api:unknown):Promise<CactusLinkWallet>{
    if(!supportsCactusLink(api))throw new BrowserWalletError('unsupported','Wallet cannot sign SEP-53 messages or inspect the Testnet account.');
    const network=await api.getNetwork();
    if(network?.networkPassphrase!==TESTNET_PASSPHRASE || !['TESTNET','testnet'].includes(network.network))
      throw new BrowserWalletError('wrong_network','Switch your Cactus Link wallet to Stellar Testnet.');
    const address=await api.getAddress();
    decodeClassicAccount(address?.publicKey);
    const wallet=new CactusLinkWallet(api,address.publicKey);
    await wallet.assertCurrent();
    return wallet;
  }
  async assertCurrent():Promise<void>{
    const [network,address]=await Promise.all([this.provider.getNetwork(),this.provider.getAddress()]);
    if(network?.networkPassphrase!==TESTNET_PASSPHRASE || !['TESTNET','testnet'].includes(network.network))
      throw new BrowserWalletError('wrong_network','Testnet signing only');
    if(address?.publicKey!==this.account)throw new BrowserWalletError('wrong_account','Wallet account changed; reconnect');
    decodeClassicAccount(address.publicKey);
  }
  async sign(bytes:Uint8Array,signal?:AbortSignal):Promise<string>{
    if(signal?.aborted)throw new BrowserWalletError('cancelled','Signing cancelled');
    if(!(bytes instanceof Uint8Array)||bytes.length===0||bytes.length>4096)
      throw new BrowserWalletError('invalid_response','Unsupported message size');
    await this.assertCurrent();
    if(signal?.aborted)throw new BrowserWalletError('cancelled','Signing cancelled');
    let message:string;
    try{message=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
    catch{throw new BrowserWalletError('invalid_response','Only UTF-8 messages are supported');}
    const result=await this.provider.signMessage({message,opts:{address:this.account,networkPassphrase:TESTNET_PASSPHRASE}});
    if(signal?.aborted)throw new BrowserWalletError('cancelled','Signing cancelled');
    if(!result||result.signerAddress!==this.account)
      throw new BrowserWalletError('wrong_account','Wallet did not attest the selected signing account');
    if(typeof result.signedMessage!=='string'||!await verifyWalletSignature(this.account,bytes,result.signedMessage))
      throw new BrowserWalletError('invalid_signature','Wallet returned an invalid SEP-53 message signature');
    await this.assertCurrent();
    if(signal?.aborted)throw new BrowserWalletError('cancelled','Signing cancelled');
    return result.signedMessage;
  }
}
