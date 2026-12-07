import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {publicOrigin,trustedHeaders} from '../../../deploy/railway-gateway.mjs';

test('Railway public origin requires HTTPS',()=>{
  assert.equal(publicOrigin({RAILWAY_PUBLIC_DOMAIN:'example.up.railway.app'}),'https://example.up.railway.app');
  assert.throws(()=>publicOrigin({RECLAIM_ORIGIN:'http://localhost:8787'}),/HTTPS/);
  assert.throws(()=>publicOrigin({}),/HTTPS domain/);
});
test('gateway discards forged ingress headers',()=>{
  const req={headers:{'x-forwarded-for':'192.0.2.1','x-forwarded-host':'evil.example',
    'x-forwarded-proto':'http','x-reclaim-proxy-secret':'attacker',
    authorization:'Bearer example',origin:'https://example.up.railway.app'},
    socket:{remoteAddress:'10.0.0.5'}};
  const headers=trustedHeaders(req,'https://example.up.railway.app','private-key');
  assert.equal(headers['x-forwarded-proto'],'https');
  assert.equal(headers['x-forwarded-host'],'example.up.railway.app');
  assert.equal(headers['x-reclaim-client-ip'],'10.0.0.5');
  assert.equal(headers['x-reclaim-proxy-secret'],'private-key');
  assert.equal(headers['x-forwarded-for'],undefined);
  assert.equal(headers.authorization,'Bearer example');
});
