import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, realpath, rm, lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

export const CODING_PILOT_REVISION = 'a0cd334655915b538ca884cdf04e9fa631d58077';
const REPO = 'overurdream-collab/AI-Software-Factory';
const BRANCH = 'dot/app-factory-pilot';
const MODEL = 'qwen2.5-coder:7b';
const MODEL_DIGEST = 'dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364';
const ID = 'app-live-' + CODING_PILOT_REVISION.slice(0,12);
const SOURCE = 'fixtures/app-pilot/server.mjs';
const OID = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const sha = value => createHash('sha256').update(value).digest('hex');
const safe = (status, reason, summary, fields={}) => ({agent:'coding',status,reason,summary,revision:CODING_PILOT_REVISION,...fields});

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

export function validateCodingEvidence({context,state,imageDigest}){
 const {spec,artifact,providerObservation} = context ?? {};
 if(context?.sourceRevision!==CODING_PILOT_REVISION||context.baseBranch!==BRANCH||
    !DIGEST.test(imageDigest)||context.imageDigest!==imageDigest||
    context.model!==MODEL||providerObservation?.modelDigest!==MODEL_DIGEST||
    spec?.id!==ID||spec.repository!==REPO||spec.baseCommit!==CODING_PILOT_REVISION||spec.testPlanId!=='task-app-v1'||
    JSON.stringify(spec.allowedPaths)!==JSON.stringify([SOURCE])||
    typeof context.acceptedAt!=='string'||!Number.isFinite(Date.parse(context.acceptedAt)))return null;
 if(artifact?.version!==2||artifact.kind!=='repository-patch'||artifact.repository!==REPO||artifact.taskId!==ID||
    artifact.baseCommit!==CODING_PILOT_REVISION||!OID.test(artifact.candidateTree)||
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
    f.baseCommit!==CODING_PILOT_REVISION||f.taskId!==ID||f.attemptId!==artifact.attemptId||
    f.candidateTree!==artifact.candidateTree||f.patchSha256!==artifact.patchSha256||
    cases?.total!==7||cases?.passed!==7||cases?.failed!==0||cases?.skipped!==0||cases?.todo!==0)return null;
 return {taskId:ID,candidateTree:artifact.candidateTree,artifactSha256:context.artifactSha256,patchSha256:artifact.patchSha256,testsPassed:7,model:MODEL,runtime:'docker',published:false};
}

/** A fixed pilot, not a generic shell, provider, or task-text dispatcher. */
export function createCodingDispatch({repositoryPath,imageDigest}={}){
 let running=false,interrupted=false;
 return async ()=>{
  if(!isAbsolute(typeof repositoryPath==='string'?repositoryPath:'')||!DIGEST.test(imageDigest??''))
   return safe('blocked','setup-required','يضبط المشغّل نسخة المصنع المحلية وصورة Docker المثبتة أولاً.');
  if(running||interrupted)
   return safe('blocked',interrupted?'reconcile-required':'busy',interrupted?'توقفت محاولة قسراً؛ يلزم التحقق من بيئتها قبل إعادة التشغيل.':'توجد تجربة تنفيذ جارية.');
  running=true;
  let root,phase='preflight';
  try{
   root=await mkdtemp(join(tmpdir(),'vhq-coding-'));
   const env=envFor(root), local=await realpath(repositoryPath);
   await mkdir(env.DOCKER_CONFIG);
   const git=(cwd,args,ms)=>execute('git',['-c','core.hooksPath='+join(root,'no-hooks'),'-c','core.fsmonitor=false','-c','protocol.ext.allow=never',...args],{cwd,env,ms});
   const origin=await git(local,['config','--local','--get','remote.origin.url']);
   const identity=origin.output.trim();
   if(origin.code!==0||!['https://github.com/'+REPO+'.git','https://github.com/'+REPO,'git@github.com:'+REPO+'.git','ssh://git@github.com/'+REPO+'.git'].includes(identity))
    return safe('blocked','wrong-repository','المستودع لا يطابق نطاق تجربة المصنع المصرح.');
   const rev=await git(local,['rev-parse','--verify',CODING_PILOT_REVISION+'^{commit}']);
   if(rev.code!==0||rev.output.trim()!==CODING_PILOT_REVISION)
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
   await materializeLocalRevision({git,root,local,checkout,revision:CODING_PILOT_REVISION});
   phase='repair';
   const run=await execute(process.execPath,['scripts/p2-live.mjs','repair','task-app-v1'],{
    cwd:checkout,env:{...env,P2_STATE_DIR:stateDir,P2_IMAGE_DIGEST:imageDigest},ms:640000});
   if(run.killed){interrupted=true;return safe('blocked','runtime-interrupted','تم إيقاف العامل عند تجاوز حدود التنفيذ؛ راجع العزل قبل التكرار.');}
   if(run.code!==0)return safe('fail','repair-not-accepted','نفّذ العامل المحاولة، لكن لم يثبت قبول المرشح. لم يُسلَّم شيء.');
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
   const evidence=validateCodingEvidence({context,state,imageDigest});
   if(!evidence)return safe('blocked','acceptance-evidence-missing','لم تتطابق أدلة القبول، فلا يُحسب التنفيذ ناجحاً.');
   return safe('pass','independent-acceptance','أنشأ العامل التطبيق في العزل واجتاز سبعة اختبارات مستقلة. لم يدمج ولم ينشر.',{...evidence,patch:context.artifact.patch});
  }catch{
   return safe('blocked',phase==='verification'?'acceptance-evidence-missing':phase==='prepare'?'pinned-checkout-unavailable':'runtime-unavailable','تعذر التحقق من بيئة التنفيذ أو دليل القبول.');
  }finally{
   try{if(root)await rm(root,{recursive:true,force:true});}catch{}
   running=false;
  }
 };
}
