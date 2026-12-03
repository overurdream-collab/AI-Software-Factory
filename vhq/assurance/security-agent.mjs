import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {realpath, stat} from 'node:fs/promises';
import {isAbsolute} from 'node:path';

const exec = promisify(execFile);
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const MAX_FILES = 512;
const MAX_BLOB = 512 * 1024;
const MAX_TOTAL = 8 * 1024 * 1024;
const MAX_REPORT = 30;
const DEADLINE = 30_000;
const decoder = new TextDecoder('utf-8', {fatal:true});
const manifestName = /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|requirements(?:[-.][^/]*)?\.txt|pyproject\.toml|setup\.(?:py|cfg)|Pipfile(?:\.lock)?|poetry\.lock|uv\.lock|Cargo\.(?:toml|lock)|go\.(?:mod|sum)|Gemfile(?:\.lock)?|composer\.(?:json|lock)|pom\.xml|build\.gradle(?:\.kts)?|pubspec\.(?:yaml|lock)|[^/]+\.(?:csproj|fsproj|vbproj)|packages\.config|project\.assets\.json)$/i;
const sourceName = /\.(?:[cm]?[jt]sx?|html?|vue|svelte)$/i;
const credentialRules = [
 ['private-key', /-----BEGIN (?:ENCRYPTED |OPENSSH |RSA |EC |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----/],
 ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
 ['aws-access-key-id', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
 ['slack-token', /\bxox[baprs]-[0-9]+-[A-Za-z0-9-]{12,}\b/],
 ['provider-token', /\bsk-(?:proj-|live_|test_)[A-Za-z0-9_-]{20,}\b/]
];
// These are conservative lexical review flags, not reachable-code or exploit claims.
const sourceRules = [
 ['dynamic-eval', /\beval\s*\([^'"0-9\s)][^)]*/],
 ['shell-enabled-child', /\bshell\s*:\s*true\b/],
 ['nonliteral-html-assignment', /\b(?:innerHTML|outerHTML)\s*=\s*(?![=\s'"])(?:[A-Za-z_$]|\x60)/]
];

const safeScope = (path) => typeof path==='string' && /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(path) && !path.split('/').some(part=>part==='.'||part==='..');
const redactPattern = path => credentialRules.some(([,rule])=>rule.test(path));
function displayPath(path){
 if(!/^[\w./ -]{1,160}$/.test(path) || redactPattern(path)){
  return 'path-sha256:'+createHash('sha256').update(path).digest('hex').slice(0,16);
 }
 return path;
}
function check(id,status,summary,more={}){
 return {id,status,summary,...more};
}

function result(revision,profile,checks,coverage={}){
 const status = checks.some(c=>c.status==='fail')?'fail':checks.some(c=>c.status==='blocked')?'blocked':'pass';
 return {agent:'security',status,revision,profile,checks,coverage:{
  network:false,candidateCodeExecuted:false,exploitTesting:false,historyScanned:false,
  notes:'Static review of the committed snapshot only. No reachability, dynamic, infrastructure, or full SAST certification.',
  ...coverage
 }};
}

/**
 * Defensive review of an operator-selected local Git checkout and exact commit ID.
 * "pilot" requires fixed operator-selected scopePaths and never implies release readiness.
 * "release" scans the tree and blocks without an independent dependency advisory audit.
 * No credentials, remote queries, repository scripts, Git hooks or worktree file reads.
 */
export async function runSecurityAgent({repositoryPath,revision,scopePaths,profile='release'}={}){
 const reportedRevision = typeof revision==='string' && OID.test(revision) ? revision : null;
 const blocked = (summary) => result(reportedRevision,profile==='pilot'?'pilot':'release',[
  check('repository-integrity','blocked',summary)
 ]);
 if(!reportedRevision || typeof repositoryPath!=='string' || !isAbsolute(repositoryPath))return blocked('Requires an absolute trusted checkout and full lowercase commit ID.');
 if(!['pilot','release'].includes(profile) ||
    (profile==='release' && scopePaths!==undefined) ||
    (profile==='pilot' && (!Array.isArray(scopePaths)||scopePaths.length<1||scopePaths.length>8||!scopePaths.every(safeScope)||new Set(scopePaths).size!==scopePaths.length)))return blocked('Invalid operator security profile or path scope.');
 const started=Date.now();
 let repo,listed;
 const git=async (args,limit=MAX_BLOB)=>{
  const remaining=DEADLINE-(Date.now()-started);
  if(remaining<1)throw Error('scan deadline');
  return (await exec('git',['--no-replace-objects','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false',...args],{
   cwd:repo,encoding:'buffer',maxBuffer:limit,timeout:Math.min(5000,remaining),windowsHide:true,
   env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0',GIT_ALLOW_PROTOCOL:'',LC_ALL:'C'}
  })).stdout;
 };
 try{
  repo=await realpath(repositoryPath);
  if(!(await stat(repo)).isDirectory())return blocked('Trusted checkout is not a directory.');
  const pinned=decoder.decode(await git(['rev-parse','--verify',reportedRevision+'^{commit}'],128)).trim();
  if(pinned!==reportedRevision)return blocked('Pinned object does not identify the requested commit.');
  listed=decoder.decode(await git(['ls-tree','-r','-z','-l',reportedRevision],2*1024*1024));
 }catch{return blocked('Could not read the pinned Git tree within the offline limits.');}
 const scopes=scopePaths??[];
 const matched=new Set();
 const selected=[];
 for(const row of listed.split('\0')){
  if(!row)continue;
  const match=/^([0-7]{6}) (blob|commit) ([a-f0-9]+) +([0-9]+|-)\t([\s\S]+)$/.exec(row);
  if(!match || !OID.test(match[3]))return blocked('Unexpected Git tree entry.');
  const [,mode,,object,size,path]=match;
  if(scopes.length&&!scopes.some(scope=>path===scope||path.startsWith(scope+'/')))continue;
  for(const scope of scopes){if(path===scope||path.startsWith(scope+'/'))matched.add(scope);}
  selected.push({mode,object,size:Number(size),path});
  if(selected.length>MAX_FILES)return blocked('Selected tree exceeds the file count limit.');
 }
 if(!selected.length||matched.size!==scopes.length)return blocked('No committed files found for one or more approved paths.');
 const manifest = selected.some(({path})=>manifestName.test(path));
 const secrets=[],risks=[];
 let bytes=0, filesScanned=0, binaryFiles=0, coverageGaps=0, secretCount=0, riskCount=0;
 for(const {mode,object,size,path} of selected){
  if(!['100644','100755'].includes(mode)||!Number.isSafeInteger(size)||size>MAX_BLOB||bytes+size>MAX_TOTAL){coverageGaps++;continue;}
  bytes+=size;
  let data,content;
  try{data=await git(['cat-file','blob',object],MAX_BLOB);}catch{coverageGaps++;continue;}
  if(data.length!==size){coverageGaps++;continue;}
  if(data.includes(0)){binaryFiles++;continue;}
  try{content=decoder.decode(data);}catch{binaryFiles++;continue;}
  filesScanned++;
  const location=displayPath(path);
  const rows=content.split('\n');
  for(let line=0;line<rows.length;line++){
   for(const [rule,pattern] of credentialRules){
    if(pattern.test(rows[line])){secretCount++;if(secrets.length<MAX_REPORT)secrets.push({rule,path:location,line:line+1});}
   }
   if(sourceName.test(path)){
    for(const [rule,pattern] of sourceRules){
     if(pattern.test(rows[line])){riskCount++;if(risks.length<MAX_REPORT)risks.push({rule,path:location,line:line+1});}
    }
   }
  }
 }
 const checks=[
  check('repository-integrity','pass','Requested full Git commit verified.'),
  check('tree-coverage',coverageGaps||!filesScanned||binaryFiles?'blocked':'pass',
   coverageGaps||!filesScanned||binaryFiles?'Some files could not be inspected as bounded UTF-8 regular files.':'Selected files inspected as bounded UTF-8 text.',
   {filesScanned,binaryFiles,coverageGaps}),
  check('committed-secrets',secretCount?'fail':'pass',secretCount?'Credential-shaped content requires review; values omitted.':'No supported credential pattern found in inspected text.',
   {findingCount:secretCount,findings:secrets}),
  check('static-risk-patterns',riskCount?'fail':'pass',riskCount?'Potential unsafe code patterns require review; line text omitted.':'No supported source-risk pattern found in inspected code.',
   {findingCount:riskCount,findings:risks}),
  check('dependency-advisories',profile==='pilot'&&!manifest?'pass':'blocked',profile==='pilot'&&!manifest?'Not applicable to this dependency-free pilot scope; no advisory audit performed.':'No independently verified dependency advisory audit is available offline.',
   {applicability:profile==='pilot'&&!manifest?'not-applicable-in-pilot':'required',manifestDetected:manifest})
 ];
 return result(reportedRevision,profile,checks,{filesScanned,binaryFiles,bytesRead:bytes});
}

// Static defensive intake of the exact bytes emitted by trusted local workers.
// No execution, networking, dependency-query, exploit or secret-value reporting.
export function scanManagerArtifacts(items){
 const findings=[];
 if(!Array.isArray(items)||!items.length||items.length>4)return {agent:'security',status:'blocked',findings,reason:'invalid-artifact-scope'};
 const targets=[];
 for(const item of items){
  if(!['factory-candidate.patch','StatusBadge.tsx','status_badge.dart'].includes(item?.filename)||
     typeof item.contents!=='string'||!item.contents.trim()||item.contents.includes('\0')||Buffer.byteLength(item.contents)>16384||
     createHash('sha256').update(item.contents).digest('hex')!==item.sha256)return {agent:'security',status:'blocked',findings:[],reason:'artifact-integrity-mismatch'};
  targets.push({workerJobId:item.workerJobId,sha256:item.sha256});
  const lines=item.contents.split('\n');
  for(let i=0;i<lines.length;i++){
   const line=lines[i];
   if(item.filename.endsWith('.patch')&&(!line.startsWith('+')||line.startsWith('+++')))continue;
   for(const [rule,pattern] of [...credentialRules,...sourceRules]){
    if(pattern.test(line)&&findings.length<MAX_REPORT)findings.push({filename:item.filename,rule,line:i+1});
   }
  }
 }
 return {agent:'security',status:findings.length?'fail':'pass',method:'static-supported-patterns-only',findings,targets};
}
