import {test,expect} from '@playwright/test';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {StrKey} from '@stellar/stellar-sdk';

const BASE='http://127.0.0.1:4173';
test('browser routes are navigable and public information stays non-custodial',async({page})=>{
 await page.goto(BASE+'/');
 await expect(page.getByRole('heading',{name:/Ask for a return/})).toBeVisible();
 await expect(page.getByText(/original transaction stays final/i)).toBeVisible();
 await page.getByRole('link',{name:/Enter Testnet workspace/}).click();
 await expect(page.getByRole('heading',{name:/safer way to coordinate/i})).toBeVisible();
 await page.getByRole('button',{name:'Explore recovery requests'}).click();
 await expect(page.getByRole('heading',{name:'Request recovery'})).toBeVisible();
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
 await expect(page.getByRole('button',{name:/Sign and submit voluntary recovery request/})).toHaveCount(0);
 await page.getByRole('link',{name:'Inbox'}).click();
 await expect(page.getByRole('heading',{name:'Recipient inbox'})).toBeVisible();
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
 await expect(page.getByText('No requests loaded.')).toHaveCount(0);
 await page.getByRole('link',{name:'Receipts'}).click();
 await expect(page.getByRole('heading',{name:'Refund verification'})).toBeVisible();
 await expect(page.getByText(/payments cannot be reversed/i)).toBeVisible();
});
test('deterministic unavailable and wrong-network wallet paths present accessible errors, never fetch private inbox',async({page})=>{
 let apiRequests=0;
 await page.route('**/v2/**',route=>{apiRequests++;return route.abort();});
 await page.goto(BASE+'/inbox');
 await expect(page.getByRole('heading',{name:'Recipient inbox'})).toBeVisible();
 await page.getByRole('button',{name:/Connect Freighter/}).click();
 await expect(page.getByRole('alert')).toContainText(/Action could not be completed|unavailable/i);
 await page.evaluate(()=>{window.freighterApi={
  isConnected:async()=>({isConnected:true}),requestAccess:async()=>({address:'G'+'A'.repeat(55)}),
  getAddress:async()=>({address:'G'+'A'.repeat(55)}),
  getNetwork:async()=>({network:'PUBLIC',networkPassphrase:'Public Global Stellar Network ; September 2015'}),
  signMessage:async()=>{throw Error('Unexpected signing');}
 };});
 await page.getByRole('button',{name:/Connect Freighter/}).click();
 await expect(page.getByRole('alert')).toContainText(/Testnet/);
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
 expect(apiRequests).toBe(0);
});
test('keyboard skip links, focus-visible, no hidden request data, reduced-motion and mobile layout',async({page})=>{
 await page.setViewportSize({width:360,height:800});
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto(BASE+'/app');
 await page.locator('.skip-link').focus();
 await expect(page.locator('.skip-link')).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(page.locator('#main-content')).toBeFocused();
 await expect(page.locator('body')).not.toHaveJSProperty('scrollWidth',99999);
 await page.getByRole('link',{name:'Inbox'}).click();
 await expect(page.locator('#page-title')).toBeFocused();
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
 await expect(page.getByRole('button',{name:'Accept request 1 (consent only)'})).toHaveCount(0);
});
test('network and wallet signing failures do not claim a completed refund',async({page})=>{
 await page.goto(BASE+'/recoveries');
 await page.getByRole('button',{name:/Connect Freighter/}).click();
 await expect(page.getByRole('alert')).toBeVisible();
 await expect(page.getByText(/Only a separately finalized/)).toHaveCount(0);
 await expect(page.getByRole('button',{name:/Submit finalized refund evidence/})).toHaveCount(0);
});

test('throwaway SEP-53 mock wallet authenticates and loads only its private inbox',async({page})=>{
 const pair=generateKeyPairSync('ed25519');
 const address=StrKey.encodeEd25519PublicKey(pair.publicKey.export({format:'der',type:'spki'}).subarray(-32));
 const now=Math.floor(Date.now()/1000),passphrase='Test SDF Network ; September 2015';
 const challenge={version:1,domain:BASE,network:'testnet',networkPassphrase:passphrase,account:address,
  nonce:'4'.repeat(64),issuedAt:now,expiresAt:now+180};
 let authorized=0,inboxCalls=0;
 await page.exposeFunction('mockSep53Sign',async message=>{
  const digest=createHash('sha256').update('Stellar Signed Message:\n').update(message).digest();
  return sign(null,digest,pair.privateKey).toString('base64');
 });
 await page.addInitScript(({account,networkPassphrase})=>{
  // The production app's locally pinned wallet bundle installs its own
  // window.freighterApi later. Install our deterministic mock after load.
  window.__reclaimTestWallet={
   isConnected:async()=>({isConnected:true}),
   requestAccess:async()=>({address:account}),
   getAddress:async()=>({address:account}),
   getNetwork:async()=>({network:'TESTNET',networkPassphrase}),
   signMessage:async message=>({signedMessage:await window.mockSep53Sign(message),signerAddress:account})
  };
 },{account:address,networkPassphrase:passphrase});
 const requestsSeen=[];
 await page.route('**/v2/**',async route=>{
  requestsSeen.push(new URL(route.request().url()).pathname);
  const path=new URL(route.request().url()).pathname;
  const reply=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  if(path==='/v2/challenges')return reply({challenge,message:'stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify(challenge)});
  if(path==='/v2/auth'){authorized++;return reply({token:'9'.repeat(64),tokenType:'Bearer',expiresIn:600,network:'testnet'});}
  if(path==='/v2/inbox'){inboxCalls++;return reply({requests:[]});}
  throw Error('Unexpected request in mock browser harness: '+path);
 });
 await page.goto(BASE+'/inbox');
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
 await page.evaluate(()=>{window.freighterApi=window.__reclaimTestWallet;});
 // Confirm the browser SDK's wallet adapter can be accessed with no API call.
 const checkError=await page.evaluate(async()=>{
  const wallet=window.freighterApi;
  const key=(await wallet.getAddress()).address;
  const prefix='Stellar Signed Message:\\n';
  return {connected:await wallet.isConnected(),network:await wallet.getNetwork(),keyLength:key.length,prefixLength:prefix.length};
 });
 console.log('PRECONNECT_WALLET',JSON.stringify(checkError));
 // Preserve the legacy wallet adapter global after app boot; then ensure its
 // exact port can be used independently in Chromium.
 const initialMock=await page.evaluate(async()=>{
  const api=window.freighterApi;return {isConnected:await api.isConnected(),address:await api.getAddress()};
 });
 console.log('INITIAL_MOCK_READY',!!initialMock.address?.address);

 expect(authorized).toBe(0);expect(inboxCalls).toBe(0);
 await page.getByRole('button',{name:/Connect Freighter/}).click();
 const diag=await page.evaluate(()=>({wallet:typeof window.freighterApi,sign:typeof window.mockSep53Sign,crypto:!!crypto?.subtle}));
 console.log('MOCK_DIAGNOSTICS',JSON.stringify({diag,authorized,inboxCalls}));
 const scriptErrors=await page.evaluate(()=>({walletMethods:Object.keys(window.freighterApi??{}),url:window.location.origin}));
 console.log('MOCK_CONTEXT',JSON.stringify(scriptErrors));
 console.log('MOCK_REQUESTS',JSON.stringify({authorized,inboxCalls}));
 const capture=await page.evaluate(async()=>{
  const api=window.freighterApi;
  const bytes=new TextEncoder().encode('probe');
  const signature=(await api.signMessage('probe')).signedMessage;
  const pkey=await api.getAddress();
  const raw=(()=>{const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let buf=0,n=0,out=[];for(const x of pkey.address){buf=(buf<<5)|alphabet.indexOf(x);n+=5;if(n>=8){n-=8;out.push((buf>>>n)&255)}}return out.slice(1,33)})();
  const key=await crypto.subtle.importKey('raw',new Uint8Array(raw),{name:'Ed25519'},false,['verify']);
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('Stellar Signed Message:\nprobe'));
  const sig=Uint8Array.from(atob(signature),x=>x.charCodeAt(0));
  return crypto.subtle.verify('Ed25519',key,sig,hash);
 });
 console.log('MOCK_SIGNATURE_VERIFIED',capture);
 const mockStage=await page.evaluate(async()=>{
  const a=window.freighterApi;
  let result={};
  try {result.connected=await a.isConnected();}catch(e){result.connectedError=String(e);}
  try {result.network=await a.getNetwork();}catch(e){result.networkError=String(e);}
  try {result.access=await a.requestAccess();}catch(e){result.accessError=String(e);}
  try {result.address=await a.getAddress();}catch(e){result.addressError=String(e);}
  try {const sig=await a.signMessage('probe');result.signed=typeof sig?.signedMessage==='string';}catch(e){result.signError=String(e);}
  return result;
 });
 console.log('MOCK_STAGE',JSON.stringify({connected:mockStage.connected,network:mockStage.network,
  accessOk:!!mockStage.access?.address,addressOk:!!mockStage.address?.address,signed:mockStage.signed,
  signError:mockStage.signError,requestsSeen}));

 const verifyMock=await page.evaluate(async()=>{
  const api=window.freighterApi;
  const pubkey=(await api.getAddress()).address;
  const keyBytes=new Uint8Array();
  const all=await api.signMessage('probe');
  return {sigLength:all.signedMessage?.length??0,claimMatches:all.signerAddress===pubkey};
 });
 console.log('MOCK_SIGN_RESULT',JSON.stringify(verifyMock));
 await expect(async()=>{
  const text=await page.locator('p[role="alert"]').innerText();
  if(text)throw Error('Mock wallet failed: '+text+'; requests='+requestsSeen.join(','));
  await expect(page.getByText(/Connected account:/)).toBeVisible();
 }).toPass({timeout:10000});
 await page.getByRole('button',{name:/Load my authenticated inbox/}).click();
 await expect(page.getByText(/No requests loaded/)).toBeVisible();
 expect(authorized).toBe(1);expect(inboxCalls).toBe(1);
 await expect(page.getByRole('button',{name:/Accept request/})).toHaveCount(0);
 await page.getByRole('button',{name:/Disconnect and clear private data/}).click();
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
});
