import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolveRoute, navigation } from '../src/routes.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('known and deep-link workspace routes resolve deterministically', () => {
  for (const name of ['/', '/request', '/inbox', '/recoveries']) {
    assert.notEqual(resolveRoute(name).kind, 'not-found');
    assert.notEqual(resolveRoute(name + (name === '/' ? '' : '/')).kind, 'not-found');
  }
  assert.equal(resolveRoute('/recoveries/123e4567-e89b-12d3-a456-426614174000').kind, 'receipt');
  assert.equal(resolveRoute('/recoveries/not-a-uuid').kind, 'not-found');
  assert.equal(resolveRoute('/not-real').kind, 'not-found');
  assert.equal(resolveRoute('//request').kind, 'not-found');
  assert.equal(new Set(navigation.map((route) => route.path)).size, navigation.length);
});

test('entry point mounts React, guards rendering and retains voluntary warning', () => {
  const page = read('../src/main.tsx');
  assert.match(page, /createRoot\(root\)\.render/);
  assert.match(page, /WorkspaceErrorBoundary/);
  assert.match(page, /cannot be reversed/);
  assert.match(page, /Accepting a recovery request does not transfer funds/);
  assert.match(page, /Integration pending/);
  assert.doesNotMatch(page, /signMessage|sendTransaction|\/v1\/requests/);
});

test('browser document loads React workspace, not old inline v1 prototype', () => {
  const html = read('../public/index.html');
  assert.match(html, /<div id="root"><\/div>/);
  assert.doesNotMatch(html, /https:\/\/esm\.sh/);
  assert.match(read('../scripts/build.mjs'), /bundle: true/);
  assert.match(html, /src="\/main\.js"/);
  assert.doesNotMatch(html, /freighterApi|onclick=|\/v1\/challenge/);
});
