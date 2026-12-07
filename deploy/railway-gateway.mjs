/** Railway HTTPS-edge gateway. Public UI and /v2 API share a single origin.
 * The existing hardened operations API stays on 127.0.0.1, inaccessible directly.
 */
import {createServer,request as proxyRequest} from 'node:http';
import {randomBytes} from 'node:crypto';
import {mkdirSync,chownSync,chmodSync,statSync} from 'node:fs';
import {isIP} from 'node:net';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deploymentConfig,createOperationsServer} from '../apps/api/src/operations-server.mjs';
import {requestHandler} from '../apps/web/scripts/serve.mjs';

const upstreamPort=8787;
const responseHeaders=new Set(['content-type','cache-control','x-content-type-options','referrer-policy',
  'x-frame-options','content-security-policy','strict-transport-security']);
export function publicOrigin(env){
  const value=env.RECLAIM_ORIGIN??(env.RAILWAY_PUBLIC_DOMAIN?'https://'+env.RAILWAY_PUBLIC_DOMAIN:null);
  if(!value)throw Error('Public HTTPS domain not configured');
  const url=new URL(value);
  if(url.origin!==value||url.protocol!=='https:'||!url.hostname.includes('.')||
     url.username||url.password||url.search||url.hash||url.pathname!=='/')
    throw Error('Public HTTPS origin required');
  return value;
}
export function trustedHeaders(req,origin,secret){
  const ip=req.socket.remoteAddress;
  if(!ip||!isIP(ip))throw Error('Missing socket address');
  // Never honor client-supplied proxy headers or untrusted X-Forwarded-For.
  return {'accept':'application/json',
    ...(typeof req.headers['content-type']==='string'?{'content-type':req.headers['content-type']}:{}),
    ...(typeof req.headers.authorization==='string'?{'authorization':req.headers.authorization}:{}),
    ...(typeof req.headers.origin==='string'?{'origin':req.headers.origin}:{}),
    'x-forwarded-proto':'https','x-forwarded-host':new URL(origin).host,
    'x-reclaim-client-ip':ip,'x-reclaim-proxy-secret':secret};
}
export function lockDownVolume(dir){
  if(dir==='/'||!dir.startsWith('/'))throw Error('Private absolute volume path required');
  mkdirSync(dir,{recursive:true,mode:0o700});
  // Railway mounts empty volumes as root. Drop privileges before listening.
  if(process.getuid?.()===0){
    chownSync(dir,10001,10001);chmodSync(dir,0o700);
    process.setgid(10001);process.setuid(10001);
  }
  const s=statSync(dir);
  if(!s.isDirectory()||(s.mode&0o077)!==0||s.uid!==process.getuid?.())
    throw Error('Refusing unprivileged or shared SQLite storage');
}
export async function handle(req,res,{origin,secret}){
  const path=req.url?.split('?',1)[0]??'';
  if(path!=='/health'&&req.headers.host!==new URL(origin).host){
    res.writeHead(421);res.end();return;
  }
  if(path!=='/health'&&!path.startsWith('/v2/')){
    await requestHandler(req,res);return;
  }
  if(!['GET','HEAD','POST'].includes(req.method??'')){
    res.writeHead(405);res.end();return;
  }
  if(!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\')||
    !(path==='/health'||/^\/v2\/[a-z0-9/\-]+$/.test(path))){
    res.writeHead(404);res.end();return;
  }
  let headers;
  try{headers=trustedHeaders(req,origin,secret);}
  catch{res.writeHead(400);res.end();return;}
  const upstream=proxyRequest({hostname:'127.0.0.1',port:upstreamPort,
    path:req.url,method:req.method,headers,timeout:16000},reply=>{
    const safe=Object.fromEntries(Object.entries(reply.headers)
      .filter(([name,value])=>responseHeaders.has(name)&&typeof value==='string'));
    res.writeHead(reply.statusCode??503,safe);reply.pipe(res);
  });
  upstream.on('timeout',()=>upstream.destroy(Error('upstream_timeout')));
  upstream.on('error',()=>{
    if(!res.headersSent)res.writeHead(503,{'content-type':'application/json','cache-control':'no-store'});
    if(!res.writableEnded)res.end('{"error":"service_unavailable"}');
  });
  let size=0;
  req.on('data',chunk=>{
    size+=chunk.length;
    if(size>8192){
      req.unpipe(upstream);upstream.destroy();
      if(!res.headersSent){res.writeHead(413);res.end();}
    }
  });
  req.pipe(upstream);
}
export function launch(env=process.env){
  const origin=publicOrigin(env),dir=resolve(env.RECLAIM_DATA_DIR??'/data');
  lockDownVolume(dir);
  const secret=randomBytes(48).toString('base64url');
  const config=deploymentConfig({...env,RECLAIM_ORIGIN:origin,
    RECLAIM_DEPLOYMENT:'tls-proxy',RECLAIM_NETWORK:'testnet',
    RECLAIM_DB_PATH:dir+'/recovery.sqlite',RECLAIM_LIMIT_DB_PATH:dir+'/limits.sqlite',
    RECLAIM_PROXY_PEERS:'127.0.0.1',RECLAIM_PROXY_SHARED_SECRET:secret,PORT:String(upstreamPort)});
  const ops=createOperationsServer(config);
  const port=Number(env.PORT??8080);
  if(!Number.isSafeInteger(port)||port<1||port>65535||port===upstreamPort)throw Error('Invalid Railway port');
  const publicServer=createServer((req,res)=>void handle(req,res,{origin,secret}).catch(()=>{
    if(!res.headersSent)res.writeHead(503);res.end();
  }));
  publicServer.headersTimeout=15000;publicServer.requestTimeout=15000;
  ops.server.listen(upstreamPort,'127.0.0.1',()=>{
    publicServer.listen(port,'0.0.0.0',()=>console.log('Stellar Reclaim Testnet gateway started'));
  });
  const shutdown=()=>{publicServer.close(()=>void ops.close().then(()=>process.exit(0),()=>process.exit(1)));publicServer.closeIdleConnections();};
  process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))launch();
