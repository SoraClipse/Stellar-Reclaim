/** Issue #89: safe, deterministic release evidence dry run.
 * No tags, GitHub releases or deployment mutations are performed.
 */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const VERSION=/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.(0|[1-9]\d*))?$/;
const SHA=/^[0-9a-f]{40}$/;
const isHex=value=>typeof value==='string'&&SHA.test(value);
export class ReleaseGateError extends Error{constructor(code){super(code);this.code=code;this.name='ReleaseGateError';}}
export function parseVersion(version){
 if(typeof version!=='string'||!VERSION.test(version))throw new ReleaseGateError('invalid_version');
 const parts=VERSION.exec(version);
 return {version,major:Number(parts[1]),minor:Number(parts[2]),patch:Number(parts[3]),rc:parts[4]===undefined?null:Number(parts[4])};
}
export function validateReleaseBaseline({tag,baseSha,headSha,commits,changedFiles,checks,repoClean=true}){
 const version=parseVersion(tag);
 if(!isHex(baseSha)||!isHex(headSha)||baseSha===headSha)throw new ReleaseGateError('invalid_commit_range');
 if(!Number.isSafeInteger(commits)||commits<1||commits>1000)throw new ReleaseGateError('empty_release_range');
 if(!Array.isArray(changedFiles)||changedFiles.length===0||changedFiles.length>1000||
  changedFiles.some(x=>typeof x!=='string'||x.length>250||x.startsWith('/')||x.includes('..')||x.includes('\\')||
   /^(?:\.env|.*\.(?:seed|pem|key|sqlite|db))$/.test(x)))throw new ReleaseGateError('unsafe_release_changes');
 if(!repoClean||!checks||checks.lint!==true||checks.typecheck!==true||checks.tests!==true||
  checks.build!==true||checks.audit!==true)throw new ReleaseGateError('verification_incomplete');
 return {version,baseSha,headSha,commits,changedFiles:[...changedFiles].sort()};
}
export function createEvidenceManifest(input,{time='not-recorded'}={}){
 const validated=validateReleaseBaseline(input);
 if(typeof time!=='string'||time.length>48)throw new ReleaseGateError('invalid_time');
 const fields={schemaVersion:1,dryRun:true,publicationAllowed:false,releaseTag:validated.version.version,
  baseSha:validated.baseSha,headSha:validated.headSha,commitCount:validated.commits,
  changedFiles:validated.changedFiles,validation:{...input.checks,repoClean:true},
  producedAt:time,evidenceType:'offline-policy-only',tagCreated:false,releasePublished:false};
 const canonical=JSON.stringify(fields);
 return {...fields,evidenceSha256:createHash('sha256').update(canonical).digest('hex')};
}
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',timeout:10000,maxBuffer:2*1024*1024}).trim();
export function runReleaseDryRun({tag,baseline,checks}){
 parseVersion(tag);
 if(!isHex(baseline))throw new ReleaseGateError('invalid_baseline');
 const head=git('rev-parse','HEAD');
 // Release must be a strict fast-forward from an accepted, real commit.
 if(head===baseline)throw new ReleaseGateError('empty_release_range');
 let mergeBase;try{mergeBase=git('merge-base',baseline,head);}catch{throw new ReleaseGateError('baseline_not_found');}
 if(mergeBase!==baseline)throw new ReleaseGateError('diverged_baseline');
 const status=git('status','--porcelain');
 if(status!=='')throw new ReleaseGateError('dirty_worktree');
 // A candidate tag must not already exist. This tool never creates tags.
 if(git('tag','--list',tag)!=='')throw new ReleaseGateError('tag_already_exists');
 const count=Number(git('rev-list','--count',baseline+'..'+head));
 const files=git('diff','--name-only',baseline,head).split('\n').filter(Boolean);
 return createEvidenceManifest({tag,baseSha:baseline,headSha:head,commits:count,changedFiles:files,
  checks,repoClean:true},{time:new Date().toISOString()});
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const tag=process.env.RECLAIM_RELEASE_TAG,baseline=process.env.RECLAIM_RELEASE_BASE_SHA;
  // CI verifies checks in preceding steps; its explicit gate cannot be bypassed
  // by a public PR tag push. CI must provide RELEASE_VERIFIED=yes in a protected job.
  const verified=process.env.RELEASE_VERIFIED==='yes';
  if(!verified)throw new ReleaseGateError('verification_incomplete');
  const data=runReleaseDryRun({tag,baseline,checks:{lint:true,typecheck:true,tests:true,build:true,audit:true}});
  console.log(JSON.stringify(data,null,2));
 }catch(e){console.error(e instanceof ReleaseGateError?e.code:String(e?.message));process.exitCode=1;}
}
