import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)), '../../dist/web');
const host = '127.0.0.1';
const port = Number(process.env.RECLAIM_WEB_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid web port');

// Explicit loopback-only development bridge. Configure the API's RECLAIM_ORIGIN
// to the browser-visible origin (default http://127.0.0.1:4173).
const apiTarget = process.env.RECLAIM_DEV_API_TARGET ?? '';
if (apiTarget && (!/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(apiTarget) || apiTarget === 'http://' + host + ':' + port))
  throw Error('Development API target must be another explicit loopback origin');

const assets = new Map([
  ['/main.js', ['main.js', 'text/javascript; charset=utf-8']],
  ['/routes.js', ['routes.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/landing.css', ['landing.css', 'text/css; charset=utf-8']],
  ['/request-accessibility.js', ['request-accessibility.js', 'text/javascript; charset=utf-8']],
  ['/freighter-client.js', ['freighter-client.js', 'text/javascript; charset=utf-8']],
  ['/reclaim-v2-client.js', ['reclaim-v2-client.js', 'text/javascript; charset=utf-8']],
  ['/components/WalletWorkspace.js', ['components/WalletWorkspace.js', 'text/javascript; charset=utf-8']],
  ['/components/RecoveryForm.js', ['components/RecoveryForm.js', 'text/javascript; charset=utf-8']],
  ['/components/RecipientInboxPreview.js', ['components/RecipientInboxPreview.js', 'text/javascript; charset=utf-8']],
  ['/vendor/varial.js', ['vendor/varial.js', 'text/javascript; charset=utf-8']],
]);

async function proxyV2(req, res) {
  if (!apiTarget) {res.writeHead(404);res.end();return;}
  if (!['GET', 'POST'].includes(req.method ?? '')) {res.writeHead(405, {'allow':'GET, POST'});res.end();return;}
  const path=req.url ?? '';
  if (!/^\/v2\/[a-z0-9/\-]+(?:\?[a-z0-9=&\-]+)?$/.test(path) ||
    path.includes('..')) {res.writeHead(404);res.end();return;}
  const chunks=[];let size=0;
  for await (const chunk of req) {
    size+=chunk.length;
    if (size>8192){res.writeHead(413,{'cache-control':'no-store'});res.end();return;}
    chunks.push(chunk);
  }
  try {
    const response=await fetch(apiTarget+path,{
      method:req.method,redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{
        'accept':'application/json',
        ...(typeof req.headers.origin==='string'?{'origin':req.headers.origin}:{}),
        ...(typeof req.headers.authorization==='string'?{'authorization':req.headers.authorization}:{}),
        ...(typeof req.headers['content-type']==='string'?{'content-type':req.headers['content-type']}:{}),
      },
      ...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})
    });
    const data=await response.arrayBuffer();
    if(data.byteLength>65536)throw Error('API proxy response too large');
    res.writeHead(response.status,{
      'content-type':response.headers.get('content-type')??'application/json',
      'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'
    });
    res.end(Buffer.from(data));
  } catch {
    res.writeHead(503,{'content-type':'application/json','cache-control':'no-store'});
    res.end('{"error":"development_api_unavailable"}');
  }
}
const requestHandler = async (req, res) => {
  const path = req.url?.split('?', 1)[0] ?? '/';
  if (path.startsWith('/v2/')){await proxyV2(req,res);return;}
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' });
    res.end();
    return;
  }
  if (path.startsWith('/v1/') || path.startsWith('//') || path.includes('..')) {
    res.writeHead(404);res.end();return;
  }
  const target = assets.get(path) ?? (path === '/' ? ['landing.html', 'text/html; charset=utf-8']
    : path === '/app' || /^\/(request|inbox|recoveries)(\/[^/]*)?\/?$/.test(path)
      ? ['index.html', 'text/html; charset=utf-8'] : null);
  if (!target) {res.writeHead(404);res.end();return;}
  try {
    const filename = resolve(root, target[0]);
    if (!(await stat(filename)).isFile()) throw Error('Not a file');
    const body = await readFile(filename);
    res.writeHead(200, {
      'content-type': target[1],
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer'
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {res.writeHead(404);res.end();}
};
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  createServer(requestHandler).listen(port, host, () => console.log('Stellar Reclaim workspace at http://' + host + ':' + port));
export { requestHandler };
