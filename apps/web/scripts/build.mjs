import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const webDir = fileURLToPath(new URL('../', import.meta.url));
const outDir = resolve(webDir, '../../dist/web');
// Shared TypeScript imports require a common rootDir above apps/ and packages/.
// Preserve the original /main.js browser entry location after compilation.
const compiledWebDir = resolve(outDir, 'apps/web/src');
if (!existsSync(resolve(compiledWebDir, 'main.js'))) throw Error('TypeScript build output missing');
mkdirSync(outDir, { recursive: true });
cpSync(compiledWebDir, outDir, { recursive: true, force: true });
cpSync(resolve(webDir, 'public'), outDir, { recursive: true });
console.log('React workspace emitted to dist/web');
