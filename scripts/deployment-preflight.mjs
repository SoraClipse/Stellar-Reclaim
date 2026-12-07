/** Issues #85/#86: Read-only packaging and deployment preflight. No actual deployment.
 * Reject unsafe configuration before an operator starts Compose/Caddy.
 */
import {readFileSync,statSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deploymentConfig} from '../apps/api/src/operations-server.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const file=p=>readFileSync(resolve(root,p),'utf8');
const fail=m=>{throw Error('Deployment preflight: '+m);};
export function packagingContract({dockerfile=file('deploy/Dockerfile.api'),compose=file('deploy/compose.yaml'),ignore=file('deploy/.dockerignore')}={}){
 if(!/USER\s+10001:10001/.test(dockerfile)||!/user:\s*["']10001:10001["']/.test(compose))fail('nonroot user required');
 if(!/node:22\.16\.0-bookworm-slim/.test(dockerfile)||!/--frozen-lockfile/.test(dockerfile))fail('pinned Node and lockfile install required');
 if(!/RECLAIM_NETWORK:\s*testnet/.test(compose)||!/RECLAIM_DEPLOYMENT:\s*tls-proxy/.test(compose))fail('testnet TLS proxy required');
 if(!/RECLAIM_DB_PATH:\s*\/var\/lib\/reclaim\/recovery\.sqlite/.test(compose)||!/RECLAIM_LIMIT_DB_PATH:\s*\/var\/lib\/reclaim\/limits\.sqlite/.test(compose))fail('durable database paths required');
 if(!/source:\s*\$\{RECLAIM_DATA_DIR:/.test(compose)||!/target:\s*\/var\/lib\/reclaim/.test(compose))fail('persistent private bind mount required');
 if(!/RECLAIM_PROXY_SHARED_SECRET:\s*\$\{RECLAIM_PROXY_SHARED_SECRET:/.test(compose))fail('external secret required');
 if(!/restart:\s*unless-stopped/.test(compose)||!/healthcheck:/.test(compose))fail('restart and liveness checks required');
 if(!/read_only:\s*true/.test(compose)||!/no-new-privileges:true/.test(compose))fail('container hardening required');
 if(!/network_mode:\s*host/.test(compose)||!/127\.0\.0\.1/.test(compose))fail('loopback-only API required');
 if(!/\.env/.test(ignore)||!/\*\.sqlite/.test(ignore)||!/\*\.seed/.test(ignore))fail('secret/database build context exclusions required');
 return {ok:true,mode:'static-contract',dockerRuntime:'nonroot',persistentStorage:true,network:'testnet',liveContainerTested:false};
}
export function deploymentPreflight(env,{stats=statSync}={}){
 const config=deploymentConfig(env);
 if(env.RECLAIM_NETWORK!=='testnet')fail('RECLAIM_NETWORK=testnet must be explicit');
 const data=env.RECLAIM_DATA_DIR;
 if(!data||!data.startsWith('/')||resolve(data)!==resolve(dirname(config.dbPath))||resolve(data)!==resolve(dirname(config.limitPath)))fail('data bind mount must match both DB parents');
 const directory=stats(resolve(data));
 if(!directory.isDirectory()||(directory.mode&0o077)!==0)fail('persistent storage must be private 0700');
 if(env.RECLAIM_PROXY_SHARED_SECRET!==config.key)fail('external proxy secret mismatch');
 return {ok:true,origin:config.origin,network:'testnet',storage:'private-bind',proxy:'https-required',publicDeploymentVerified:false};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{console.log(JSON.stringify({packaging:packagingContract(),preflight:deploymentPreflight(process.env)}));}
 catch(error){console.error(String(error?.message??error));process.exitCode=1;}
}
