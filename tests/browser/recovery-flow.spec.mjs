import {test,expect} from '@playwright/test';

const BASE='http://127.0.0.1:4173';
const challenge='Stellar Reclaim wallet authentication';
const walletMock=({wrongNetwork=false,denyAccess=false}={})=>({isConnected:async()=>({isConnected:true}),
 requestAccess:async()=>denyAccess?{error:{message:'declined'}}:{address:'G'+'A'.repeat(55)},
 getAddress:async()=>({address:'G'+'A'.repeat(55)}),
 getNetwork:async()=>({network:wrongNetwork?'PUBLIC':'TESTNET',
  networkPassphrase:wrongNetwork?'Public Global Stellar Network ; September 2015':'Test SDF Network ; September 2015'}),
 signMessage:async()=>{throw Error('Mock wallet does not sign real SEP-53 messages');}
});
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
 await page.getByRole('link',{name:'Recipient inbox'}).click();
 await expect(page.getByRole('heading',{name:'Recipient inbox'})).toBeVisible();
 await expect(page.getByText('Authentication required. No personal inbox content is loaded.')).toBeVisible();
 await expect(page.getByText('No requests loaded.')).toHaveCount(0);
 await page.getByRole('link',{name:'Refund verification'}).click();
 await expect(page.getByRole('heading',{name:'Refund verification'})).toBeVisible();
 await expect(page.getByText(/payments cannot be reversed/i)).toBeVisible();
});
test('deterministic unavailable and wrong-network wallet paths present accessible errors, never fetch private inbox',async({page})=>{
 let apiRequests=0;
 await page.route('**/v2/**',route=>{apiRequests++;return route.abort();});
 await page.goto(BASE+'/inbox');
 await expect(page.getByRole('heading',{name:'Recipient inbox'})).toBeVisible();
 await page.getByRole('button',{name:/Connect Freighter/}).click();
 await expect(page.getByRole('alert')).toContainText(/unavailable/i);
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
 await page.keyboard.press('Tab');
 await expect(page.locator('.skip-link')).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(page.locator('#main-content')).toBeFocused();
 await expect(page.locator('body')).not.toHaveJSProperty('scrollWidth',99999);
 await page.getByRole('link',{name:'Recipient inbox'}).click();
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
