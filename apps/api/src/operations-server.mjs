import {createServer} from 'node:http';
import {isIP} from 'node:net';
import {createSecureService} from './secure-service.mjs';
import {DistributedLimiter} from './distributed-limiter.mjs';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {statSync} from 'node:fs';

// Explicit opt-in only. A separately configured TLS-terminating reverse
// proxy MUST connect to this loopback service, never directly to the Internet.
export function deploymentConfig(env){
 const origin=env.RECLAIM_ORIGIN,dbPath=env.RECLAIM_DB_PATH,limitPath=env.RECLAIM_LIMIT_DB_PATH;
 if(env.RECLAIM_DEPLOYMENT!=='tls-proxy')throw Error('Explicit RECLAIM_DEPLOYMENT=tls-proxy required');
 const expected=new URL(origin);
 if(expected.protocol!=='https:'||expected.username||expected.password||expected.search||expected.hash||expected.pathname!=='/')throw Error('HTTPS origin required');
 if(!dbPath||!limitPath||dbPath===':memory:'||limitPath===':memory:'||!dbPath.startsWith('/')||!limitPath.startsWith('/')||resolve(dbPath)===resolve(limitPath))throw Error('Separate absolute persistent database paths required');
 for(const path of [dbPath,limitPath]){
  try{if((statSync(dirname(resolve(path))).mode&0o077)!==0)throw Error('Private 0700 storage directories required');}
  catch(e){if(e.message==='Private 0700 storage directories required')throw e;throw Error('Provision private storage directories before starting');}
 }
 const port=Number(env.PORT??8787);
 if(!Number.isSafeInteger(port)||port<1||port>65535)throw Error('Invalid port');
 const allowed=(env.RECLAIM_PROXY_PEERS??'').split(',').map(s=>s.trim()).filter(Boolean);
 if(!allowed.length||allowed.some(x=>!/^((127\.0\.0\.1)|(\[::1\]))$/.test(x)))throw Error('Only explicitly permitted loopback proxy peers supported');
 const key=env.RECLAIM_PROXY_SHARED_SECRET;
 if(!key||key.length<32||key.length>256||!/^[A-Za-z0-9_-]+$/.test(key))throw Error('Require a high-entropy proxy shared secret');
 if(env.RECLAIM_NETWORK&&env.RECLAIM_NETWORK!=='testnet')throw Error('Testnet only');
 return {origin:expected.origin,dbPath:resolve(dbPath),limitPath:resolve(limitPath),port,allowed,key};
}
const tracedPaths=new Set(['/health','/v2/challenges','/v2/auth','/v2/logout','/v2/requests','/v2/inbox','/v2/refunds','/v2/decisions','/v2/notifications','/v2/notifications/subscription','/v2/notifications/ack']);
export function redactedRoute(path){return tracedPaths.has(path)?path:/^\/v2\/receipts\/[0-9a-f]{64}$/.test(path)?'/v2/receipts/:digest':'other';}
export function createOperationsServer(config,{now=()=>Date.now()}={}){
 const limiter=new DistributedLimiter(config.limitPath,{now});
 let service;
 try{service=createSecureService({origin:config.origin,dbPath:config.dbPath,network:'testnet',sharedLimiter:limiter});}
 catch(e){limiter.close();throw e;}
 let active=0,closing=false;
 const metrics={requests:0,rejected:0,errors:0};
 const addHeaders={'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-frame-options':'DENY','content-security-policy':"default-src 'none'",'strict-transport-security':'max-age=31536000; includeSubDomains'};
 const log=(id,method,path,status,elapsed)=>console.log(JSON.stringify({kind:'request',requestId:id,method,path,status,durationMs:elapsed}));
 const server=createServer(async(req,res)=>{
  active++;
  const id=randomUUID(),start=now(),method=req.method??'GET';
  let status=503,path='unknown';
  const reply=(code,body)=>{status=code;res.writeHead(code,{'content-type':'application/json; charset=utf-8',...addHeaders});res.end(JSON.stringify(body));};
  try{
   const peer=req.socket.remoteAddress;
   if(!config.allowed.includes(peer))return reply(403,{error:'untrusted_proxy'});
   // A reverse proxy injects this header; strip it from all external requests.
   const presented=req.headers['x-reclaim-proxy-secret'];
   if(typeof presented!=='string'||Buffer.byteLength(presented)!==Buffer.byteLength(config.key)||!timingSafeEqual(Buffer.from(presented),Buffer.from(config.key)))return reply(403,{error:'untrusted_proxy'});
   if(req.headers['x-forwarded-proto']!=='https'||req.headers['x-forwarded-host']!==new URL(config.origin).host)return reply(403,{error:'proxy_misconfigured'});
   const clientIp=req.headers['x-reclaim-client-ip'];
   if(typeof clientIp!=='string'||!isIP(clientIp))return reply(403,{error:'proxy_misconfigured'});
   if(!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\'))return reply(400,{error:'invalid_path'});
   // Never include arbitrary user-controlled path segments or receipt digests in logs.
   path=redactedRoute(new URL(req.url,config.origin).pathname);
   if(!['GET','HEAD','POST'].includes(method))return reply(405,{error:'method_not_allowed'});
   if(!limiter.check('ip',clientIp,120,60_000)||!limiter.check('endpoint',clientIp+'|'+method+'|'+path,40,60_000))return reply(429,{error:'rate_limited'});
   const chunks=[];let size=0;
   for await(const chunk of req){size+=chunk.length;if(size>8192)return reply(413,{error:'request_too_large'});chunks.push(chunk);}
   const headers=new Headers();
   for(const [name,val] of Object.entries(req.headers)){if(name==='authorization'||name==='origin'||name==='content-type'||name==='accept')if(typeof val==='string')headers.set(name,val);}
   const response=await service.handle(new Request(new URL(req.url,config.origin),{method,headers,...(!['GET','HEAD'].includes(method)?{body:Buffer.concat(chunks)}:{})}));
   status=response.status;
   res.writeHead(status,{...Object.fromEntries(response.headers),...addHeaders});
   res.end(await response.text());
  }catch{metrics.errors++;reply(503,{error:'service_unavailable'});}
  finally{
   active--;metrics.requests++;if(status>=400)metrics.rejected++;
   log(id,method,path,status,Math.max(0,now()-start));
  }
 });
 server.maxConnections=128;
 server.headersTimeout=15_000;
 server.requestTimeout=15_000;
 server.keepAliveTimeout=5_000;
 server.maxRequestsPerSocket=100;
 return {server,metrics,close:()=>new Promise((resolveClose,reject)=>{
  if(closing)return resolveClose();
  closing=true;server.close(err=>{try{service.close();limiter.close();}catch(e){return reject(e);}if(err)reject(err);else resolveClose();});
  server.closeIdleConnections();
 })};
}
if(process.argv[1]&&new URL('file://'+resolve(process.argv[1])).href===import.meta.url){
 const config=deploymentConfig(process.env),ops=createOperationsServer(config);
 ops.server.listen(config.port,'127.0.0.1',()=>console.log('Reclaim TLS-proxy upstream on loopback'));
 let shutting=false;const shutdown=()=>{if(shutting)return;shutting=true;ops.close().then(()=>process.exit(0),()=>process.exit(1));};
 process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
}
