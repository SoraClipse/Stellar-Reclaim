/** Narrow fail-closed checks for accidentally committed key material, not a full DLP scanner.
 * Track source files via git, not arbitrary dependencies or build artifacts.
 */
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
const paths=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean)
 .filter(p=>/\.(?:mjs|js|ts|tsx|json|ya?ml|md|env|sh)$/.test(p))
 .filter(p=>!p.startsWith('tests/fixtures/')&&!p.startsWith('docs/verification/'));
const findings=[];
for(const path of paths){
 let content;
 try{content=readFileSync(path,'utf8');}catch{continue;}
 const checks=[
  {kind:'stellar_seed',pattern:/\bS[A-Z2-7]{55}\b/g},
  {kind:'private_key_pem',pattern:/-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----/g},
  {kind:'github_token',pattern:/\bgh[pousr]_[A-Za-z0-9_]{30,}\b/g},
  {kind:'bearer_token',pattern:/\bBearer\s+[0-9a-f]{64}\b/gi}
 ];
 for(const {kind,pattern} of checks){for(const match of content.matchAll(pattern)) findings.push({path,kind,line:content.slice(0,match.index).split('\n').length});}
}
if(findings.length){
 for(const x of findings)console.error(JSON.stringify(x));
 process.exitCode=1;
}else console.log('No obvious tracked source key patterns found (not a full secret scanner)');
