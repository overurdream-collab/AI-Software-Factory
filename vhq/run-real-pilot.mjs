import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,realpath,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {PostgresStore} from './postgres-store.mjs';
import {createTaskIntake} from './task-intake.mjs';
import {freeRepositoryGenerator} from './free-repository-generator.mjs';
const pin='604d47df81a2c19261d275322196de1e560e4c53';
const repository='overurdream-collab/AI-Software-Factory';
const env=process.env;
assert.equal(env.VHQ_RUN_REAL_PILOT,'1');assert.equal(env.PGDATABASE,'factory_test_db');assert.equal(env.PGHOST,'127.0.0.1');assert.equal(env.PGPORT,'55432');assert.equal(env.PGUSER,'factory_app');assert.ok(env.PGPASSWORD&&env.OPENROUTER_API_KEY);
assert.match(env.VHQ_FREE_MODEL??'',/^[\w./-]+:free$/);assert.match(env.VHQ_IMAGE_DIGEST??'',/^sha256:[a-f0-9]{64}$/);
const repo=await realpath(env.VHQ_FACTORY_CHECKOUT);
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',timeout:30000}).trim();
assert.equal(git('rev-parse','HEAD'),pin);assert.equal(git('status','--porcelain'),'');
assert.equal(git('remote','get-url','origin').replace(/\.git$/,''),'https://github.com/'+repository);
execFileSync('docker',['image','inspect',env.VHQ_IMAGE_DIGEST],{stdio:'ignore',timeout:15000});
const load=p=>import(pathToFileURL(join(repo,p)).href);
const {enqueueSpec,normalizeDeliveryFailures}=await load('src/attempt-store.mjs');
const {tick}=await load('src/worker-loop.mjs');
const {repairRepository}=await load('src/repository-worker.mjs');
const {createProjectRunner}=await load('src/sandbox.mjs');
const {stageProject}=await load('src/workspace.mjs');
const {verifyRepositoryArtifact,P2_TEST_PLAN}=await load('scripts/acceptance.mjs');
const {Pool}=await import('pg');
const pool=new Pool({host:'127.0.0.1',port:55432,database:'factory_test_db',user:'factory_app',password:env.PGPASSWORD,ssl:false,max:4,connectionTimeoutMillis:3000,statement_timeout:12000});
const underlying=new PostgresStore({pool,normalizeState:normalizeDeliveryFailures});
const id='real-pilot-'+randomUUID();
const root=resolve(env.VHQ_PILOT_ROOT);await mkdir(root,{recursive:true});
const runRoot=join(root,id);await mkdir(runRoot);
const goal='Fix clamp to enforce both lower and upper bounds while preserving the named export. Return only full revised JavaScript source. Do not change tests.';
const spec={version:1,id,role:'dev',goal,deps:[],repository,baseCommit:pin,allowedPaths:['fixtures/p2-clamp/clamp.mjs'],testPlanId:'p2-clamp-v1',limits:{maxAttempts:1,maxReviewAttempts:1,deadlineMs:180000,maxPatchBytes:16384}};
const limits={timeoutMs:60000,memoryMb:256,cpus:1,pids:64,maxOutputBytes:262144};
const clock=Date.now, hash=s=>createHash('sha256').update(s).digest('hex');
try{
 // Dedicated pilot scope: never let tick claim the older synthetic dev tasks.
 // Restrict all task/spec mutations to this single task while preserving other stored tasks.
 const store={transact:fn=>underlying.transact(s=>{
  const other=s.tasks.filter(t=>t.id!==id);
  const local={...s,tasks:s.tasks.filter(t=>t.id===id)};
  const result=fn(local);
  if(result&&typeof result.then==='function')throw Error('async callback');
  if(local.tasks.some(t=>t.id!==id))throw Error('unexpected task');
  Object.assign(s,local,{tasks:[...other,...local.tasks]});return result;
 })};
 const intake=createTaskIntake({store,enqueueSpec,policy:{...spec,expiresAt:clock()+300000}});
 await intake({id,goal,repository,baseCommit:pin,allowedPaths:spec.allowedPaths,testPlanId:spec.testPlanId});
 const persist=(task,event)=>store.transact(s=>{
  const t=s.tasks.find(t=>t.id===id);
  if(t?.state!=='running'||t.token!==task.token||t.attemptId!==task.attemptId||t.expiresAt<=clock())throw Error('stale evidence lease');
  s.repositoryEvidence??=[];s.repositoryEvidence.push({taskId:id,attemptId:task.attemptId,at:clock(),...event});
 });
 const result=await tick({store,role:'dev',worker:'vhq-B',reviewer:'vhq-F-verifier',ttl:60000,maxAttempts:1,maxReviewAttempts:1,deadlineMs:180000,
 execute:async(task,signal)=>{
  const generate=freeRepositoryGenerator({modelID:env.VHQ_FREE_MODEL,onEvidence:e=>persist(task,{phase:'generation',...e})});
  const runner=createProjectRunner({store,taskId:id,attemptId:task.attemptId,leaseToken:task.token,owner:task.worker,clock,imageDigest:env.VHQ_IMAGE_DIGEST});
  return repairRepository({spec,attemptId:task.attemptId,repositoryPath:repo,root:runRoot,generate,runProject:async input=>{
   const staged=await stageProject(input.workspace,input.signal);
   try{const r=await runner({...input,workspace:staged.workspace});if(r.runtime!=='docker'||r.imageDigest!==env.VHQ_IMAGE_DIGEST||r.commands.some(c=>[125,126,127].includes(c.exitCode)))throw Error('sandbox failure');return r;}finally{await staged.cleanup();}
  },testPlan:P2_TEST_PLAN,runnerLimits:limits,signal,onEvidence:({phase,result})=>persist(task,{phase,commands:result.commands.map(c=>({exitCode:c.exitCode,stdoutSha256:hash(c.stdout??''),stderrSha256:hash(c.stderr??'')}))})});
 },
 verify:(task,signal)=>verifyRepositoryArtifact({spec,artifact:task.artifact,repositoryPath:repo,root:runRoot,store,attemptId:task.attemptId,leaseToken:task.reviewToken,owner:'vhq-F-verifier',imageDigest:env.VHQ_IMAGE_DIGEST,runnerLimits:limits,signal,logRoot:join(runRoot,'logs')})});
 const state=await underlying.transact(s=>{const t=s.tasks.find(t=>t.id===id);return {id,state:t?.state,attempts:t?.attempts,artifact:t?.artifact,evidence:t?.evidence,events:(s.repositoryEvidence??[]).filter(e=>e.taskId===id)};});
 await writeFile(join(runRoot,'result.json'),JSON.stringify(state,null,2),{flag:'wx'});
 console.log(JSON.stringify({id,result,report:join(runRoot,'result.json')}));
 assert.equal(result.state,'accepted');
}finally{await underlying.close();}
