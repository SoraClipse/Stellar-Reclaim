import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateDraft,PRIVATE_INBOX_GUARD} from '../src/request-accessibility.ts';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const valid={sender:'G'+'A'.repeat(55),transactionHash:'b'.repeat(64),operationIndex:'0',requestedAmount:'1.0000001'};

test('valid structural draft passes without attempting to submit a transaction',()=>{
 assert.deepEqual(validateDraft(valid),{});
 assert.deepEqual(validateDraft({...valid,operationIndex:'99',requestedAmount:'0.0000001'}),{});
});
test('negative draft validation rejects empty fields, overflow, malformed references, and zero-value payment',()=>{
 for(const key of Object.keys(valid))assert.ok(validateDraft({...valid,[key]:''})[key],key);
 for(const amount of ['0','0.0000000','-1','1e4','1.12345678','100000000000000','1.',' 1','abc'])
  assert.ok(validateDraft({...valid,requestedAmount:amount}).requestedAmount,amount);
 for(const index of ['-1','100','1.2','01','a','2e1'])
  assert.ok(validateDraft({...valid,operationIndex:index}).operationIndex,index);
 assert.ok(validateDraft({...valid,sender:'S'+valid.sender.slice(1)}).sender);
 assert.ok(validateDraft({...valid,transactionHash:'z'.repeat(64)}).transactionHash);
});
test('recovery form has labels, accessible error references, submit semantics, and first invalid focus',()=>{
 const form=read('../src/components/RecoveryForm.tsx');
 for(const key of ['sender','transactionHash','operationIndex','requestedAmount']){
  assert.match(form,new RegExp("'request-'\\+key"));
  assert.match(form,/htmlFor=/);
 }
 assert.match(form,/aria-invalid=/);
 assert.match(form,/aria-describedby=/);
 assert.match(form,/role="alert"/);
 assert.match(form,/role="status"/);
 assert.match(form,/aria-live="polite"/);
 assert.match(form,/onSubmit=\{submit\}/);
 assert.match(form,/\.focus\(\)/);
 assert.match(form,/type="submit"/);
 assert.match(form,/No recovery request was signed or sent/);
 assert.doesNotMatch(form,/\bfetch\s*\(|sendTransaction|signMessage|localStorage/);
});
test('private inbox does not expose address or request content before wallet authentication',()=>{
 const inbox=read('../src/components/RecipientInboxPreview.tsx');
 assert.match(inbox,/Authentication required/);
 assert.match(inbox,/disabled aria-describedby=/);
 assert.match(inbox,/PRIVATE_INBOX_GUARD/);
 assert.doesNotMatch(inbox,/\bfetch\s*\(|localStorage|mountRecipientInbox|\.snapshot/);
 assert.doesNotMatch(PRIVATE_INBOX_GUARD,/G[A-Z2-7]{55}|[a-f0-9]{64}/);
});
test('navigation includes skip link, route focus management and current-page semantics',()=>{
 const app=read('../src/main.tsx');
 assert.match(app,/className="skip-link"/);
 assert.match(app,/href="#main-content"/);
 assert.match(app,/aria-current=\{route\.path === path \? 'page'/);
 assert.match(app,/id="page-title"/);
 assert.match(app,/getElementById\('page-title'\)/);
 assert.match(app,/\.focus\(\)/);
 assert.match(app,/useEffect/);
 assert.match(app,/RecoveryForm/);
 assert.match(app,/RecipientInboxPreview/);
});
test('360px styles preserve touch target sizes, wrapping, visible focus and reduced motion',()=>{
 const css=read('../public/styles.css');
 assert.match(css,/@media\s*\(max-width:\s*420px\)/);
 assert.match(css,/min-height:\s*44px/);
 assert.match(css,/:focus-visible/);
 assert.match(css,/overflow-wrap:\s*anywhere/);
 assert.match(css,/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
 assert.doesNotMatch(css,/overflow-x:\s*hidden/);
});

test('authenticated recipient renderer labels each decision and restores focus after wallet outcomes',()=>{
 const inbox=read('../src/recipient-inbox.ts');
 assert.match(inbox,/aria-describedby/);
 assert.match(inbox,/aria-label/);
 assert.match(inbox,/role', kind === 'error' \? 'alert' : 'status'/);
 assert.match(inbox,/next\?\.focus\(\)/);
 assert.match(inbox,/button\.disabled = pending/);
 assert.match(inbox,/inbox\.snapshot/);
 assert.doesNotMatch(inbox,/innerHTML\s*=/);
});

test('unauthenticated receipt preview does not echo route ids into screen-reader announcements',()=>{
 const app=read('../src/main.tsx');
 assert.doesNotMatch(app,/Receipt \\?\$\{route\.id\}/);
 assert.match(app,/Receipt details require verified access/);
 assert.match(app,/id="main-content" tabIndex=\{-1\}/);
});
