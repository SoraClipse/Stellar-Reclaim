import { cpSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const webDir = fileURLToPath(new URL('../', import.meta.url));
const outDir = resolve(webDir, '../../dist/web');
// Shared TypeScript imports require a common rootDir above apps/ and packages/.
// Preserve the original /main.js browser entry location after compilation.
const compiledWebDir = resolve(outDir, 'apps/web/src');
if (!existsSync(resolve(compiledWebDir, 'main.js'))) throw Error('TypeScript build output missing');
mkdirSync(outDir, { recursive: true });
cpSync(compiledWebDir, outDir, { recursive: true, force: true });
cpSync(resolve(webDir, 'public'), outDir, { recursive: true });
// Bundle published by @stellar/varial-sdk@7.0.0: copy locally, no runtime CDN.
const sdk = resolve(webDir, '../../node_modules/@stellar/varial-sdk/build/index.min.js');
if (!existsSync(sdk)) throw Error('Pinned Varial SDK bundle missing: run pnpm install --frozen-lockfile');
const vendorDir = resolve(outDir, 'vendor');
mkdirSync(vendorDir, { recursive: true });
copyFileSync(sdk, resolve(vendorDir, 'varial.js'));
// A self-contained bundle avoids the CDN and allows real UI browser tests.
await build({
  entryPoints: [resolve(webDir, 'src/main.tsx')],
  outfile: resolve(outDir, 'main.js'),
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022',
  jsx: 'transform', define: {'process.env.NODE_ENV': '"production"'},
  logLevel: 'warning'
});
console.log('React workspace bundled locally, with pinned wallet SDK at dist/web');

