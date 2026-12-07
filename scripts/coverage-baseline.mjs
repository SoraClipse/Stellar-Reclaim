/** Issue #80: reproducible, measured Node V8 coverage baseline.
 * This script does not invent coverage values or silently treat missing files as 100%.
 */
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const config=JSON.parse(readFileSync(resolve(root,'coverage.config.json'),'utf8'));
export function coverageArgs(configuration=config){
 return ['--experimental-strip-types','--experimental-test-coverage','--test',
  ...configuration.targets.map(path=>'--test-coverage-include=**/'+path.split('/').at(-1)),
  ...configuration.tests];
}
export function parseCoverageOutput(stdout,configuration=config){
 const match=(value,key)=>Number(new RegExp('^# '+key+' (\\d+)$','m').exec(value)?.[1]);
 const summary={tests:match(stdout,'tests'),passed:match(stdout,'pass'),
  failed:match(stdout,'fail'),skipped:match(stdout,'skipped')};
 if(!Number.isSafeInteger(summary.tests)||summary.tests===0||summary.failed!==0||
  summary.passed+summary.failed+summary.skipped!==summary.tests)
  throw Error('Coverage test execution is not clean');
 const entries=[];
 for(const line of stdout.split('\n')){
  if(!line.startsWith('# ')||!line.includes(' | '))continue;
  const parts=line.slice(2).split('|').map(x=>x.trim());
  if(parts.length<4||parts[0]==='file'||parts[0]==='all files')continue;
  const metrics=parts.slice(1,4).map(Number);
  if(metrics.some(x=>!Number.isFinite(x)||x<0||x>100))continue;
  entries.push({file:parts[0],lines:metrics[0],branches:metrics[1],functions:metrics[2]});
 }
 const targets=configuration.targets.map(path=>{
  const basename=path.split('/').at(-1);
  const found=entries.find(x=>x.file===path||x.file.endsWith('/'+path)||x.file===basename||x.file.endsWith('/'+basename));
  if(!found)throw Error('Missing measured coverage for '+path);
  return {file:path,lines:found.lines,branches:found.branches,functions:found.functions};
 });
 return {schemaVersion:1,runtime:process.version,scope:'targeted-critical-paths',...summary,targets};
}
export function runCoverage(){
 const result=spawnSync(process.execPath,coverageArgs(),{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error('Coverage test run failed: '+(result.stdout??'').split('\n').slice(-50).join('\n'));
 return parseCoverageOutput(result.stdout);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const result=runCoverage(),output=JSON.stringify(result,null,2)+'\n';
  if(process.env.COVERAGE_REPORT_FILE)writeFileSync(resolve(root,process.env.COVERAGE_REPORT_FILE),output,{flag:'w',mode:0o600});
  process.stdout.write(output);
 }catch(e){console.error('COVERAGE FAILED: '+String(e?.message));process.exitCode=1;}
}
