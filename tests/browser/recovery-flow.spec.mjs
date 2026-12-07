import {test,expect} from '@playwright/test';
import {createHash,generateKeyPairSync,sign,verify} from 'node:crypto';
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
 await page.evaluate(()=>{window.freighterApi=undefined;});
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
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await page.getByRole('link',{name:'Inbox'}).click();
 await expect(page.locator('#page-title')).toBeFocused();
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
 await expect(page.getByRole('button',{name:'Accept request 1 (consent only)'})).toHaveCount(0);
});
test('network and wallet signing failures do not claim a completed refund',async({page})=>{
 await page.goto(BASE+'/recoveries');
 await expect(page.getByRole('heading',{name:'Refund verification'})).toBeVisible();
 await page.evaluate(()=>{window.freighterApi=undefined;});
 await page.getByRole('button',{name:/Connect Freighter/}).click();
 await expect(page.getByRole('alert')).toContainText(/unavailable/i);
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
  if(path==='/v2/auth'){
   const body=route.request().postDataJSON();
   expect(body.challenge).toEqual(challenge);
   const digest=createHash('sha256').update('Stellar Signed Message:\n').update('stellar-reclaim.wallet-ownership.v1\n'+JSON.stringify(challenge)).digest();
   expect(verify(null,digest,pair.publicKey,Buffer.from(body.signature,'base64'))).toBe(true);
   authorized++;return reply({token:'9'.repeat(64),tokenType:'Bearer',expiresIn:600,network:'testnet'});}
  if(path==='/v2/inbox'){expect(route.request().headers().authorization).toBe('Bearer '+'9'.repeat(64));inboxCalls++;return reply({requests:[]});}
  throw Error('Unexpected request in mock browser harness: '+path);
 });
 await page.goto(BASE+'/inbox');
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
 await page.evaluate(()=>{window.freighterApi=window.__reclaimTestWallet;});
 expect(authorized).toBe(0);expect(inboxCalls).toBe(0);
 await page.getByRole('button',{name:/Connect Freighter/}).click();
 await expect(page.getByText(/Connected account:/)).toBeVisible({timeout:10000});
 await page.getByRole('button',{name:/Load my authenticated inbox/}).click();
 await expect.poll(()=>inboxCalls).toBe(1);
 await expect(page.getByRole('status')).toContainText('Action completed.');
 await expect(page.getByText(/No requests loaded/)).toBeVisible();
 expect(authorized).toBe(1);expect(inboxCalls).toBe(1);
 await expect(page.getByRole('button',{name:/Accept request/})).toHaveCount(0);
 await page.getByRole('button',{name:/Disconnect and clear private data/}).click();
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
});
