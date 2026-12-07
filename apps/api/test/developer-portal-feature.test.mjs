import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPortalServer} from '../../../docs/developer-portal/serve.mjs';
const html=readFileSync(new URL('../../../docs/developer-portal/index.html',import.meta.url),'utf8');
test('developer portal navigation resolves all section anchors',()=>{
 const ids=new Set([...html.matchAll(/<section id="([^"]+)"/g)].map(m=>m[1]));
 const anchors=[...html.matchAll(/<a href="#([^"]+)"/g)].map(m=>m[1]);
 assert.equal(anchors.length,6);
 assert.deepEqual(new Set(anchors),ids);
 assert.match(html,/Wallet SDK v1/);
 assert.match(html,/API v2/);
 assert.match(html,/Offline verification CLI v1/);
 assert.match(html,/webhooks v1/i);
 assert.match(html,/mock-demo\.mjs/);
 assert.match(html,/refundVerified: false/);
 assert.doesNotMatch(html,/https?:\/\/cdn\.|<script|G[A-Z2-7]{55}/);
});
test('standalone portal serves HTML on local loopback and rejects unrelated routes',async()=>{
 const server=createPortalServer();
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const root='http://127.0.0.1:'+server.address().port;
  const response=await fetch(root+'/');
  assert.equal(response.status,200);
  assert.match(await response.text(),/Stellar Reclaim Developer Portal/);
  assert.match(response.headers.get('content-security-policy'),/default-src 'none'/);
  assert.equal((await fetch(root+'/index.html')).status,200);
  assert.equal((await fetch(root+'/config.json')).status,404);
  assert.equal((await fetch(root+'/index.html',{method:'POST'})).status,405);
 }finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
