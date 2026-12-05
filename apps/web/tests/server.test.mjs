import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { requestHandler } from '../scripts/serve.mjs';

test('web preview rejects API endpoints, mutations and unknown assets', async () => {
  const server = createServer(requestHandler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;
    for (const path of ['/v1/challenge', '/v1/requests', '/old-prototype', '/missing.js']) {
      const response = await fetch(base + path);
      assert.equal(response.status, 404, path);
    }
    const posted = await fetch(base + '/request', { method: 'POST' });
    assert.equal(posted.status, 405);
    assert.equal(posted.headers.get('allow'), 'GET, HEAD');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
