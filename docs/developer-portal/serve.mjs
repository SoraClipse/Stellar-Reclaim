/** Local-only static portal with no privileged APIs, secret handling or remote assets. */
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
const html=readFileSync(new URL('./index.html',import.meta.url));
export function createPortalServer(){
 return createServer((req,res)=>{
  const method=req.method??'GET';
  const headers={'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
   'x-content-type-options':'nosniff','referrer-policy':'no-referrer','cache-control':'no-store'};
  if(!['GET','HEAD'].includes(method)){
   res.writeHead(405,{...headers,allow:'GET, HEAD'});res.end();return;
  }
  if(!['/','/index.html'].includes(req.url)){
   res.writeHead(404,headers);res.end();return;
  }
  res.writeHead(200,{...headers,'content-type':'text/html; charset=utf-8','content-length':html.length});
  res.end(method==='HEAD'?undefined:html);
 });
}
if(process.argv[1]&&new URL('file://'+resolve(process.argv[1])).href===import.meta.url){
 const server=createPortalServer();const port=Number(process.env.PORT??8788);
 if(!Number.isSafeInteger(port)||port<1||port>65535)throw Error('Invalid local portal port');
 server.listen(port,'127.0.0.1',()=>console.log('Developer portal at http://127.0.0.1:'+port));
}
