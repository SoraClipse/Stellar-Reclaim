import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const webDir = fileURLToPath(new URL('../', import.meta.url));
const outDir = resolve(webDir, '../../dist/web');
if (!existsSync(resolve(outDir, 'main.js'))) throw Error('TypeScript build output missing');
mkdirSync(outDir, { recursive: true });
cpSync(resolve(webDir, 'public'), outDir, { recursive: true });
console.log('React workspace emitted to dist/web');
