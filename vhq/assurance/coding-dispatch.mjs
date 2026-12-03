import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, realpath, rm, lstat, cp, writeFile, chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {SQLiteStore} from '../../src/sqlite-store.mjs';
import {codingProgress,providerFailureReason} from './coding-reasons.mjs';
import {validateWorkIntent} from '../operations/intent.mjs';

// Historical pilot identity for legacy report consumers; never an execution default.
export const CODING_PILOT_REVISION = 'a0cd334655915b538ca884cdf04e9fa631d58077';
const REPO = 'overurdream-collab/AI-Software-Factory';
const BRANCH = 'dot/app-factory-pilot';
const MODEL = 'qwen2.5-coder:7b';
const MODEL_DIGEST = 'dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364';
const SOURCE = 'fixtures/app-pilot/server.mjs';
const OID = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const sha = value => createHash('sha256').update(value).digest('hex');
const safe = (status, reason, summary, fields={}) => ({agent:'coding',status,reason,summary,...fields});

function execute(file,args,{cwd,env,ms=15000}){
 return new Promise((resolve,reject)=>{
  const group = process.platform !== 'win32';
  const p = spawn(file,args,{cwd,env,shell:false,windowsHide:true,detached:group,stdio:['ignore','pipe','pipe']});
  let bytes=0, chunks=[], killed=false;
  function stop(){
   if(killed)return;
   killed=true;
   try { if(group&&p.pid)process.kill(-p.pid,'SIGKILL');else p.kill('SIGKILL'); } catch {}
  }
  const timer=setTimeout(stop,ms);
  p.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>256*1024)stop();else chunks.push(chunk);});
  p.stderr.on('data',chunk=>{bytes+=chunk.length;if(bytes>256*1024)stop();});
  p.once('error',err=>{clearTimeout(timer);reject(err);});
  p.once('close',code=>{clearTimeout(timer);resolve({code,output:Buffer.concat(chunks).toString('utf8'),killed});});
 });
}

function envFor(root){
 const env={};
 for(const k of ['PATH','Path','SystemRoot','WINDIR','ComSpec','PATHEXT','TMP','TEMP','TMPDIR'])
  if(process.env[k])env[k]=process.env[k];
 return {...env, HOME:root, USERPROFILE:root, XDG_CONFIG_HOME:root,
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(root,'no-gitconfig'),GIT_TERMINAL_PROMPT:'0',GIT_NO_REPLACE_OBJECTS:'1',
  DOCKER_CONFIG:join(root,'docker'), DOCKER_HOST:process.platform==='win32'?'npipe:////./pipe/docker_engine':'unix:///var/run/docker.sock',
  OLLAMA_NO_CLOUD:'1',GITHUB_REF_NAME:BRANCH};
}

// Fetch the approved object explicitly. A clone of the current operator branch may
// not include a pinned object reachable only through a remote-tracking ref.
export async function materializeLocalRevision({git,root,local,checkout,revision}){
 if(!OID.test(revision??'')||![root,local,checkout].every(isAbsolute))throw Error('invalid checkout pin');
 await mkdir(checkout);
 if((await git(checkout,['init','--quiet','--template='],20000)).code!==0)throw Error('checkout init failed');
 if((await git(checkout,['fetch','--quiet','--no-tags','--no-recurse-submodules','--',local,revision],60000)).code!==0)
  throw Error('pinned local object fetch failed');
 const fetched=await git(checkout,['rev-parse','--verify','FETCH_HEAD^{commit}']);
 if(fetched.code!==0||fetched.output.trim()!==revision)throw Error('pinned fetch mismatch');
 if((await git(checkout,['update-ref','refs/heads/approved-pilot',revision],15000)).code!==0||
    (await git(checkout,['checkout','--quiet','--detach',revision],30000)).code!==0)throw Error('pinned checkout failed');
 const exact=await git(checkout,['rev-parse','HEAD']);
 if(exact.code!==0||exact.output.trim()!==revision)throw Error('revision mismatch');
}
async function readJson(path,max=1024*1024){
 const stat=await lstat(path);
 if(!stat.isFile()||stat.size>max)throw Error('invalid evidence file');
 return JSON.parse(await readFile(path,'utf8'));
}

export function validateCodingEvidence({context,state,imageDigest,revision,baseBranch,intentDigest=null}){
 if(!OID.test(revision??''))return null;
 const ID='app-live-'+revision.slice(0,12)+(intentDigest?'-'+intentDigest.slice(0,16):'');
 const {spec,artifact,providerObservation} = context ?? {};
 if(!OID.test(revision??'')||context?.sourceRevision!==revision||context.baseBranch!==baseBranch||
    (intentDigest!==null&&context.intentDigest!==intentDigest)||
    !DIGEST.test(imageDigest)||context.imageDigest!==imageDigest||
    context.model!==MODEL||providerObservation?.modelDigest!==MODEL_DIGEST||
    spec?.id!==ID||spec.repository!==REPO||spec.baseCommit!==revision||spec.testPlanId!=='task-app-v1'||
    JSON.stringify(spec.allowedPaths)!==JSON.stringify([SOURCE])||
    typeof context.acceptedAt!=='string'||!Number.isFinite(Date.parse(context.acceptedAt)))return null;
 if(artifact?.version!==2||artifact.kind!=='repository-patch'||artifact.repository!==REPO||artifact.taskId!==ID||
    artifact.baseCommit!==revision||!OID.test(artifact.candidateTree)||
    typeof artifact.patch!=='string'||Buffer.byteLength(artifact.patch)>16384||
    artifact.patchSha256!==sha(artifact.patch)||context.artifactSha256!==sha(JSON.stringify(artifact))||
    JSON.stringify(artifact.changedPaths)!==JSON.stringify([SOURCE]))return null;
 if(!Array.isArray(state?.tasks)||!Array.isArray(state?.attempts)||typeof artifact.attemptId!=='string'||!artifact.attemptId)return null;
 const task=state.tasks.find(t=>t?.id===ID&&t.attemptId===artifact.attemptId&&t.state==='accepted');
 const review=state.attempts.find(r=>r?.taskId===ID&&r.attemptId===artifact.attemptId&&
   r.phase==='review'&&r.owner==='app-independent-F'&&r.state==='passed'&&r.artifactSha256===context.artifactSha256);
 if(!task||!review||typeof review.evidence!=='string')return null;
 let f;
 try {f=JSON.parse(review.evidence);}catch{return null;}
 const cases=f?.tests;
 if(f?.kind!=='acceptance'||f?.passed!==true||f.repository!==REPO||
    f.verifierId!=='app-independent-F'||f.runtime!=='docker'||f.imageDigest!==imageDigest||
    f.baseCommit!==revision||f.taskId!==ID||f.attemptId!==artifact.attemptId||
    f.candidateTree!==artifact.candidateTree||f.patchSha256!==artifact.patchSha256||
    cases?.total!==7||cases?.passed!==7||cases?.failed!==0||cases?.skipped!==0||cases?.todo!==0)return null;
 return {taskId:ID,candidateTree:artifact.candidateTree,artifactSha256:context.artifactSha256,patchSha256:artifact.patchSha256,testsPassed:7,model:MODEL,runtime:'docker',published:false};
}

/** Operator-pinned bounded app qualification. Task text grants no capabilities. */
export function createCodingDispatch({repositoryPath,imageDigest,sourceRevision=process.env.FACTORY_SOURCE_REVISION,baseBranch=process.env.FACTORY_BASE_BRANCH,evidenceRoot=process.env.FACTORY_EVIDENCE_ROOT}={}){
 let running=false,interrupted=false;
 return async (intent=null)=>{
  if(intent!==null&&(!validateWorkIntent(intent,'build-pilot')||!['build-proof','multi-proof','build-delivery'].includes(intent.profile)))
   return safe('blocked','invalid-intent','التكليف لا يطابق نطاق التطبيق المصرح.');
  if(!isAbsolute(typeof repositoryPath==='string'?repositoryPath:'')||!DIGEST.test(imageDigest??'')||
     !OID.test(sourceRevision??'')||!isAbsolute(typeof evidenceRoot==='string'?evidenceRoot:'')||
     !/^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,160}$/.test(baseBranch??'')||baseBranch.includes('..'))
   return safe('blocked','setup-required','يضبط المشغّل نسخة المصنع المحلية وصورة Docker المثبتة أولاً.');
  if(running||interrupted)
   return safe('blocked',interrupted?'reconcile-required':'busy',interrupted?'توقفت محاولة قسراً؛ يلزم التحقق من بيئتها قبل إعادة التشغيل.':'توجد تجربة تنفيذ جارية.');
  running=true;
  let root,checkpointPath,retained=false,phase='preflight';
  try{
   await mkdir(evidenceRoot,{recursive:true,mode:0o700});
   const evidenceInfo=await lstat(evidenceRoot);
   if(!evidenceInfo.isDirectory()||evidenceInfo.isSymbolicLink())throw Error('invalid evidence root');
   checkpointPath=await mkdtemp(join(evidenceRoot,'accepted-app-'));
   await chmod(checkpointPath,0o700);
   root=await mkdtemp(join(tmpdir(),'vhq-coding-'));
   const env=envFor(root), local=await realpath(repositoryPath);
   await mkdir(env.DOCKER_CONFIG);
   const git=(cwd,args,ms)=>execute('git',['-c','core.hooksPath='+join(root,'no-hooks'),'-c','core.fsmonitor=false','-c','protocol.ext.allow=never',...args],{cwd,env,ms});
   const origin=await git(local,['config','--local','--get','remote.origin.url']);
   const identity=origin.output.trim();
   if(origin.code!==0||!['https://github.com/'+REPO+'.git','https://github.com/'+REPO,'git@github.com:'+REPO+'.git','ssh://git@github.com/'+REPO+'.git'].includes(identity))
    return safe('blocked','wrong-repository','المستودع لا يطابق نطاق تجربة المصنع المصرح.');
   const rev=await git(local,['rev-parse','--verify','HEAD']);
   const clean=await git(local,['status','--porcelain','--untracked-files=no']);
   if(rev.code!==0||rev.output.trim()!==sourceRevision||clean.code!==0||clean.output.trim())
    return safe('blocked','revision-missing','النسخة التجريبية المثبتة غير موجودة محلياً.');
   let docker;
   try{docker=await execute('docker',['image','inspect','node@'+imageDigest],{cwd:root,env});}catch{}
   if(docker?.code!==0)return safe('blocked','docker-image-unavailable','Docker أو الصورة المحددة غير متاح محلياً؛ لم تُحمّل أي صورة.');
   let model;
   try{
    const tags=await fetch('http://127.0.0.1:11434/api/tags',{redirect:'error',signal:AbortSignal.timeout(3500)});
    if(tags.ok){
     let body='',total=0;
     for await(const chunk of tags.body){total+=chunk.length;if(total>256*1024)break;body+=Buffer.from(chunk).toString('utf8');}
     if(total<=256*1024)model=JSON.parse(body).models?.find(x=>(x.name===MODEL||x.model===MODEL)&&x.digest===MODEL_DIGEST);
    }
   }catch{}
   if(!model)return safe('blocked','ollama-model-unavailable','Ollama أو النموذج المحلي المثبت غير متاح؛ لا يوجد بديل مدفوع.');
   phase='prepare';
   const checkout=join(root,'checkout'), stateDir=join(root,'state');
   await mkdir(stateDir);
   await materializeLocalRevision({git,root,local,checkout,revision:sourceRevision});
   await writeFile(join(checkpointPath,'manifest.json'),JSON.stringify({version:1,sourceRevision,baseBranch,imageDigest,intentDigest:intent?.digest??null,state:'running'})+'\n',{mode:0o600});
   const intentPath=join(root,'task-intent.json');
   if(intent)await writeFile(intentPath,JSON.stringify(intent)+'\n',{mode:0o600});
   phase='repair';
   const run=await execute(process.execPath,['scripts/p2-live.mjs','repair','task-app-v1'],{
    cwd:checkout,env:{...env,GITHUB_REF_NAME:baseBranch,P2_BASE_BRANCH:baseBranch,P2_EXPECTED_SOURCE_REVISION:sourceRevision,P2_STATE_DIR:stateDir,P2_IMAGE_DIGEST:imageDigest,...(intent?{P2_TASK_INTENT_FILE:intentPath}:{})},ms:1680000});
   if(run.killed){interrupted=true;return safe('blocked','runtime-interrupted','تم إيقاف العامل عند تجاوز حدود التنفيذ؛ راجع العزل قبل التكرار.');}
   if(run.code!==0){
    let reason='repair-not-accepted', progress=null;
    try{reason=providerFailureReason((await readJson(join(stateDir,'execution-failure.json'),1024))?.reason)??reason;}catch{}
    try{progress=codingProgress(await readJson(join(stateDir,'repair-progress.json'),1024));}catch{}
    return safe('fail',reason,'نفّذ العامل المحاولة، لكن لم يثبت قبول المرشح. لم يُسلَّم شيء.',{progress});
   }
   phase='verification';
   const context=await readJson(join(stateDir,'context.json'));
   const dbPath=join(stateDir,'state.sqlite');
   const info=await lstat(dbPath);
   if(!info.isFile()||info.size>8*1024*1024)throw Error('invalid state');
   const db=new DatabaseSync(dbPath,{readOnly:true});
   let state;
   try{
    const row=db.prepare('SELECT payload FROM factory_state WHERE id=1 AND length(payload)<=?').get(4*1024*1024);
    state=JSON.parse(row?.payload??'null');
   }finally{db.close();}
   const evidence=validateCodingEvidence({context,state,imageDigest,revision:sourceRevision,baseBranch,intentDigest:intent?.digest??null});
   if(!evidence)return safe('blocked','acceptance-evidence-missing','لم تتطابق أدلة القبول، فلا يُحسب التنفيذ ناجحاً.');
   phase='browser';
   const {verifyAppBrowserArtifact}=await import('../../scripts/app-browser-container.mjs');
   const browserAcceptance=await verifyAppBrowserArtifact({context,repositoryPath:checkout,checkpointPath:stateDir});
   const browserTests=browserAcceptance?.tests;
   if(browserAcceptance?.version!==1||browserAcceptance.passed!==true||browserAcceptance.verifierId!=='app-browser-F'||
      browserAcceptance.testedTree!==context.artifact.candidateTree||browserAcceptance.patchSha256!==context.artifact.patchSha256||
      browserTests?.total!==4||browserTests.passed!==4||browserTests.failed!==0||browserTests.skipped!==0)throw Error('browser acceptance not proven');
   phase='verification';
   const evidenceStore=new SQLiteStore(dbPath);
   try{await evidenceStore.transact(s=>{
    s.browserAcceptances??=[];
    if(!s.browserAcceptances.some(r=>r.owner==='app-browser-F'&&r.artifactSha256===context.artifactSha256&&r.evidence===JSON.stringify(browserAcceptance)))
     s.browserAcceptances.push({owner:'app-browser-F',state:'passed',artifactSha256:context.artifactSha256,evidence:JSON.stringify(browserAcceptance)});
   });}finally{evidenceStore.close();}
   context.browserAcceptance=browserAcceptance;
   await writeFile(join(stateDir,'context.json'),JSON.stringify(context)+'\n',{mode:0o600});
   await cp(stateDir,checkpointPath,{recursive:true,force:true,errorOnExist:false});
   for(const name of ['state.sqlite','context.json','state-summary.json']){try{await chmod(join(checkpointPath,name),0o600);}catch(e){if(e.code!=='ENOENT')throw e;}}
   await writeFile(join(checkpointPath,'manifest.json'),JSON.stringify({version:1,sourceRevision,baseBranch,imageDigest,intentDigest:intent?.digest??null,state:'independently-accepted',artifactSha256:context.artifactSha256,candidateTree:context.artifact.candidateTree})+'\n',{mode:0o600});
   retained=true;
   const review=state.attempts.find(r=>r.taskId===context.spec.id&&r.attemptId===context.artifact.attemptId&&r.phase==='review'&&r.state==='passed'&&r.artifactSha256===context.artifactSha256);
   return safe('pass','independent-acceptance','أنشأ العامل المرشح في العزل واجتاز الاختبارات المستقلة المثبتة. التسليم إلى GitHub خطوة منفصلة.',{...evidence,revision:sourceRevision,baseCommit:sourceRevision,checkpointPath,intentDigest:intent?.digest??null,independentAccepted:true,browserAcceptance,acceptance:JSON.parse(review.evidence),patch:context.artifact.patch});
  }catch{
   return safe('blocked',phase==='browser'?'browser-acceptance-failed':phase==='verification'?'acceptance-evidence-missing':phase==='prepare'?'pinned-checkout-unavailable':'runtime-unavailable','تعذر التحقق من بيئة التنفيذ أو دليل القبول.');
  }finally{
   // Keep host-only attempt evidence before removing the disposable checkout.
   // Raw SQLite stays private on this host and is never a public delivery artifact.
   try{
    if(root&&checkpointPath){
     const stateDir=join(root,'state');
     try{await cp(stateDir,checkpointPath,{recursive:true,force:true,errorOnExist:false});}catch(e){if(e.code!=='ENOENT')throw e;}
     for(const name of ['state.sqlite','state.sqlite-wal','state.sqlite-shm','context.json','state-summary.json']){try{await chmod(join(checkpointPath,name),0o600);}catch(e){if(e.code!=='ENOENT')throw e;}}
    }
    retained=true;
   }catch{
    interrupted=true;
    try{await writeFile(join(checkpointPath,'recovery.json'),JSON.stringify({state:'evidence-copy-failed',retainedSourceDirectory:root})+'\n',{mode:0o600});}catch{}
   }
   // A failed evidence copy must never erase the only recoverable attempt.
   try{if(root&&retained)await rm(root,{recursive:true,force:true});}catch{interrupted=true;}
   running=false;
  }
 };
}
