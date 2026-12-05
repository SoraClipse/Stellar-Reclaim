import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)), '../../dist/web');
const host = '127.0.0.1';
const port = Number(process.env.RECLAIM_WEB_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid web port');
const assets = new Map([
  ['/main.js', ['main.js', 'text/javascript; charset=utf-8']],
  ['/routes.js', ['routes.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);
const requestHandler = async (req, res) => {
  const path = req.url?.split('?', 1)[0] ?? '/';
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' });
    res.end();
    return;
  }
  if (path.startsWith('/v1/') || path.startsWith('//') || path.includes('..')) {
    res.writeHead(404);
    res.end();
    return;
  }
  const target = assets.get(path) ?? (path === '/' || /^\/(request|inbox|recoveries)(\/[^/]*)?\/?$/.test(path)
    ? ['index.html', 'text/html; charset=utf-8'] : null);
  if (!target) {
    res.writeHead(404);
    res.end();
    return;
  }
  try {
    const filename = resolve(root, target[0]);
    if (!(await stat(filename)).isFile()) throw Error('Not a file');
    const body = await readFile(filename);
    res.writeHead(200, {
      'content-type': target[1],
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404);
    res.end();
  }
};
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) createServer(requestHandler).listen(port, host, () => {
  console.log(`Stellar Reclaim workspace at http://${host}:${port}`);
});
export { requestHandler };
