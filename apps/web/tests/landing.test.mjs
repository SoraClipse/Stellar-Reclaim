import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {requestHandler} from '../scripts/serve.mjs';
import {resolveRoute,navigation} from '../src/routes.ts';
const source=path=>readFileSync(new URL(path,import.meta.url),'utf8');
test('public landing page is accessible, responsive and honest about Testnet and finality',()=>{
  const html=source('../public/landing.html'),css=source('../public/landing.css');
  for(const content of ['<main id="main">','<nav aria-label="Public navigation">','Skip to main content','href="/app"','id="how-it-works"','id="limitations"','cannot be reversed','voluntary','Testnet','not a payment']){
    assert.ok(html.toLowerCase().includes(content.toLowerCase()),content);
  }
  assert.match(html,/<html lang="en">/);
  assert.match(html,/<meta name="viewport"/);
  assert.match(html,/<h1 id="hero-heading">/);
  assert.match(css,/@media\(max-width:520px\)/);
  assert.match(css,/:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(html,/<script\b|seed phrase.*input|privateKey/i);
});
test('landing opens a working workspace route without exposing historical inline app',()=>{
  assert.equal(resolveRoute('/app').kind,'home');
  assert.ok(navigation.some(route=>route.path==='/app'));
});
test('public root serves landing and /app serves the existing React workspace',
  {skip:!existsSync(new URL('../../../dist/web/landing.html',import.meta.url))},async()=>{
  const server=createServer(requestHandler);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const address=server.address(),base='http://127.0.0.1:'+address.port;
    const landing=await fetch(base+'/'),html=await landing.text();
    assert.equal(landing.status,200);assert.match(html,/Ask for a return/);
    const app=await fetch(base+'/app'),appHtml=await app.text();
    assert.equal(app.status,200);assert.match(appHtml,/<div id="root"><\/div>/);
    const stylesheet=await fetch(base+'/landing.css');
    assert.equal(stylesheet.status,200);assert.match(await stylesheet.text(),/\.hero/);
    assert.equal((await fetch(base+'/not-a-page')).status,404);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
