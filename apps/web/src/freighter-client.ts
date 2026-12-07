/**
 * Browser Freighter/Varial adapter for the pinned 7.0.0 package bundle.
 * The bundle is copied locally by web:build, never loaded from a runtime CDN.
 */
export interface FreighterApi {
  isConnected():Promise<{isConnected:boolean;error?:{message?:string}}>;
  requestAccess():Promise<{address:string;error?:{message?:string}}>;
  getAddress():Promise<{address:string;error?:{message?:string}}>;
  getNetwork():Promise<{network:string;networkPassphrase:string;error?:{message?:string}}>;
  signMessage(message:string,opts?:{address?:string;networkPassphrase?:string}):Promise<{
    signedMessage:string|null;signerAddress:string;error?:{message?:string}
  }>;
}
declare global { interface Window {freighterApi?:FreighterApi} }
export const TESTNET_PASSPHRASE='Test SDF Network ; September 2015';
const PREFIX='Stellar Signed Message:\n';
const ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export class BrowserWalletError extends Error {
  readonly code:'unavailable'|'wrong_network'|'wrong_account'|'cancelled'|'invalid_signature'|'unsupported'|'invalid_response';
  constructor(code:BrowserWalletError['code'],message:string){super(message);this.name='BrowserWalletError';this.code=code;}
}
function unwrapped<T extends {error?:{message?:string}}>(result:T):T{
  if(result?.error)throw new BrowserWalletError('cancelled','The wallet declined or could not complete the operation.');
  if(!result||typeof result!=='object')throw new BrowserWalletError('invalid_response','Invalid wallet response');
  return result;
}
function fromBase32(value:string):number[]{
  let bits=0,acc=0;const bytes:number[]=[];
  for(const letter of value){
    const n=ALPHABET.indexOf(letter);
    if(n<0)throw new BrowserWalletError('wrong_account','Invalid wallet account encoding');
    acc=(acc<<5)|n;bits+=5;
    if(bits>=8){bits-=8;bytes.push((acc>>>bits)&255);}
  }
  if(bits && (acc&((1<<bits)-1)))throw new BrowserWalletError('wrong_account','Invalid wallet account padding');
  return bytes;
}
function crc16(bytes:readonly number[]):number{
  let crc=0;
  for(const byte of bytes){crc^=byte<<8;for(let j=0;j<8;j++){crc=(crc&0x8000) ? (((crc<<1)^0x1021)&0xffff) : ((crc<<1)&0xffff);}}
  return crc;
}
/** Return the actual raw Ed25519 key, rejecting malformed or forged Stellar StrKeys. */
export function decodeClassicAccount(address:string):Uint8Array {
  if(!/^G[A-Z2-7]{55}$/.test(address))throw new BrowserWalletError('wrong_account','Expected a classic Stellar G address');
  const bytes=fromBase32(address);
  const checksum=crc16(bytes.slice(0,-2));
  if(bytes.length!==35||bytes[0]!==48||bytes[33]!== (checksum&255)||bytes[34]!== (checksum>>8))
    throw new BrowserWalletError('wrong_account','Wallet account checksum mismatch');
  return new Uint8Array(bytes.slice(1,33));
}
function decodeSignature(sig:string):Uint8Array {
  if(typeof sig!=='string')throw new BrowserWalletError('invalid_signature','Missing message signature');
  if(/^[0-9a-fA-F]{128}$/.test(sig)){
    return new Uint8Array(Array.from({length:64},(_,n)=>parseInt(sig.slice(n*2,n*2+2),16)));
  }
  if(!/^(?:[A-Za-z0-9+/]{4}){21}[A-Za-z0-9+/]{2}==$/.test(sig))
    throw new BrowserWalletError('invalid_signature','Invalid wallet signature encoding');
  let raw:string;
  try{raw=atob(sig);}catch{throw new BrowserWalletError('invalid_signature','Invalid base64 signature');}
  if(raw.length!==64||btoa(raw)!==sig)throw new BrowserWalletError('invalid_signature','Noncanonical signature');
  return Uint8Array.from(raw,ch=>ch.charCodeAt(0));
}
/** Independently verify the SEP-53 digest, signature and claimed account in WebCrypto. */
export async function verifyWalletSignature(account:string,message:Uint8Array,signature:string):Promise<boolean>{
  const pub=decodeClassicAccount(account),signatureBytes=decodeSignature(signature);
  const prefix=new TextEncoder().encode(PREFIX);
  const preimage=new Uint8Array(prefix.length+message.length);
  preimage.set(prefix);preimage.set(message,prefix.length);
  const digest=await crypto.subtle.digest('SHA-256',preimage);
  try{
    const key=await crypto.subtle.importKey('raw',pub,{name:'Ed25519'},false,['verify']);
    return crypto.subtle.verify('Ed25519',key,signatureBytes,digest);
  }catch{
    throw new BrowserWalletError('unsupported','Ed25519 verification is unavailable in this browser');
  }
}
export function randomHex():string {
  const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);
  return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
}
export class FreighterWallet {
  readonly account:string;
  private readonly api:FreighterApi;
  private constructor(api:FreighterApi,account:string){this.api=api;this.account=account;}
  private static async checkNetwork(api:FreighterApi):Promise<void>{
    const result=unwrapped(await api.getNetwork());
    if(result.network!=='TESTNET'||result.networkPassphrase!==TESTNET_PASSPHRASE)
      throw new BrowserWalletError('wrong_network','Switch Freighter to Stellar Testnet before continuing.');
  }
  static async connect(api:FreighterApi|undefined):Promise<FreighterWallet>{
    if(!api)throw new BrowserWalletError('unavailable','Freighter/Varial wallet extension is unavailable.');
    for(const name of ['isConnected','requestAccess','getAddress','getNetwork','signMessage'] as const)
      if(typeof api[name]!=='function')throw new BrowserWalletError('unsupported','Freighter wallet capability unavailable');
    const installed=unwrapped(await api.isConnected());
    if(installed.isConnected!==true)throw new BrowserWalletError('unavailable','Install and unlock the Freighter/Varial extension.');
    await FreighterWallet.checkNetwork(api);
    const access=unwrapped(await api.requestAccess());
    decodeClassicAccount(access.address);
    const wallet=new FreighterWallet(api,access.address);
    await wallet.assertCurrent();
    return wallet;
  }
  async assertCurrent():Promise<void>{
    await FreighterWallet.checkNetwork(this.api);
    const current=unwrapped(await this.api.getAddress());
    if(current.address!==this.account)throw new BrowserWalletError('wrong_account','Wallet account changed. Reconnect before continuing.');
    decodeClassicAccount(current.address);
  }
  async sign(bytes:Uint8Array,signal?:AbortSignal):Promise<string>{
    if(signal?.aborted)throw new BrowserWalletError('cancelled','Signing cancelled');
    if(!(bytes instanceof Uint8Array)||bytes.length===0||bytes.length>4096)
      throw new BrowserWalletError('invalid_response','Unsupported message size');
    await this.assertCurrent();
    if(signal?.aborted)throw new BrowserWalletError('cancelled','Signing cancelled');
    let message:string;
    try{message=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
    catch{throw new BrowserWalletError('invalid_response','Only UTF-8 SEP-53 messages are supported');}
    // Request the exact authenticated G-account, and pass the Testnet passphrase where supported.
    let result:Awaited<ReturnType<FreighterApi['signMessage']>>;
    try{result=unwrapped(await this.api.signMessage(message,{address:this.account,networkPassphrase:TESTNET_PASSPHRASE}));}
    catch(error){
      if(error instanceof BrowserWalletError)throw error;
      throw new BrowserWalletError('cancelled','The wallet signing request was declined or interrupted');
    }
    if(signal?.aborted)throw new BrowserWalletError('cancelled','Signing cancelled');
    if(result.signerAddress!==this.account)throw new BrowserWalletError('wrong_account','Wallet signed using a different account');
    if(!result.signedMessage||!await verifyWalletSignature(this.account,bytes,result.signedMessage))
      throw new BrowserWalletError('invalid_signature','Wallet signature failed independent SEP-53 verification');
    await this.assertCurrent();
    if(signal?.aborted)throw new BrowserWalletError('cancelled','Signing cancelled');
    return result.signedMessage;
  }
}
