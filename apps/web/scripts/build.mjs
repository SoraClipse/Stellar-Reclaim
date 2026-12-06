import { cpSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const webDir = fileURLToPath(new URL('../', import.meta.url));
const outDir = resolve(webDir, '../../dist/web');
if (!existsSync(resolve(outDir, 'main.js'))) throw Error('TypeScript build output missing');
mkdirSync(outDir, { recursive: true });
cpSync(resolve(webDir, 'public'), outDir, { recursive: true });
// Bundle published by @stellar/varial-sdk@7.0.0: copy locally, no runtime CDN.
const sdk = resolve(webDir, '../../node_modules/@stellar/varial-sdk/build/index.min.js');
if (!existsSync(sdk)) throw Error('Pinned Varial SDK bundle missing: run pnpm install --frozen-lockfile');
const vendorDir = resolve(outDir, 'vendor');
mkdirSync(vendorDir, { recursive: true });
copyFileSync(sdk, resolve(vendorDir, 'varial.js'));
console.log('React workspace and pinned local wallet SDK emitted to dist/web');
