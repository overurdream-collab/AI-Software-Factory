import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PostgresStore} from './postgres-store.mjs';
import {createTaskIntake} from './task-intake.mjs';
import {inspectProvider} from './provider-manager.mjs';
const pinned={'intake.mjs':'9239a6bc4f562b38ae2c2500859b70ed5fd7140b','attempt-store.mjs':'79a73b72e954378cc9edf978f8b035499962ff49','leases.mjs':'60fc8bef83ec4b026fc3691bf427167628131294','repository-worker.mjs':'bec30a1f6be19a7898879f1c230d4f199f9ef9b6','workspace.mjs':'244e9157f1d23f3d353609709bce39d79b213531','sandbox.mjs':'60c814618372937a60082e4767fddf3772369737','patch-adapter.mjs':'53b7fae71346988271c6251f0e03f123bba0f8d2'};
const hash=s=>createHash('sha256').update(s).digest('hex');
const source='export function add(a,b) { return a-b; }\n';
const goal='Repair the public synthetic addition fixture so add returns the sum of two numbers. Return only the complete JavaScript source; no markdown, tools or explanation.';
const e=process.env;
async function main(){
 if(e.VHQ_RUN_WORKER_PILOT!=='1'||e.PGHOST!=='127.0.0.1'||e.PGPORT!=='55432'||e.PGUSER!=='factory_app'||e.PGDATABASE!=='factory_test_db'||!e.PGPASSWORD)throw Error('explicit isolated worker configuration required');
 const model=e.VHQ_WORKER_MODEL;
 if(!model?.endsWith(':free'))throw Error('explicit free model required');
 const provider=await inspectProvider('openrouter');
 if(provider.state!=='catalog-verified'||provider.freeTier!==true||!provider.models.includes(model))throw Error('free provider not verified');
 const image=JSON.parse(execFileSync('docker',['image','inspect','node:22-alpine'],{encoding:'utf8',timeout:10000}))[0];
 const digest=image?.RepoDigests?.find(x=>/^node@sha256:[a-f0-9]{64}$/.test(x))?.split('@')[1];
 if(!digest)throw Error('locally installed node:22-alpine with repository digest required; no automatic pull');
 const dir=mkdtempSync(join(tmpdir(),'vhq-worker-'));let store,pool,lease,failExecution;
 const id='worker-pilot-'+randomUUID(), owner='vhq-worker-b-pilot';
 try{
  const modules=join(dir,'modules'),repo=join(dir,'repo'),root=join(dir,'work');
  for(const p of [modules,repo,root])mkdirSync(p);
  for(const [file,sha] of Object.entries(pinned)){
   const bytes=execFileSync('git',['cat-file','blob',sha],{maxBuffer:1048576});
   if(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==sha)throw Error('pinned module mismatch');
   writeFileSync(join(modules,file),bytes);
  }
  const d=await import(pathToFileURL(join(modules,'attempt-store.mjs')).href);
  const l=await import(pathToFileURL(join(modules,'leases.mjs')).href);failExecution=l.failExecution;
  const {repairRepository}=await import(pathToFileURL(join(modules,'repository-worker.mjs')).href);
  const {stageProject}=await import(pathToFileURL(join(modules,'workspace.mjs')).href);
  const {createProjectRunner}=await import(pathToFileURL(join(modules,'sandbox.mjs')).href);
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','core.autocrlf=false',...args],{cwd:repo,encoding:'utf8',timeout:30000}).trim();
  git('init');writeFileSync(join(repo,'add.mjs'),source);
  writeFileSync(join(repo,'test.mjs'),"import assert from 'node:assert/strict'; import {add} from './add.mjs'; for(const [a,b] of [[2,3],[-4,7],[0,0],[9,-2],[1.5,2.25]]) assert.equal(add(a,b),a+b); console.log('trusted fixture assertions passed');\n");
  git('add','--','add.mjs','test.mjs');git('-c','user.name=VHQ Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-m','Synthetic public fixture baseline');
  const baseCommit=git('rev-parse','HEAD');
  const {Pool}=await import('pg');pool=new Pool({host:'127.0.0.1',port:55432,user:'factory_app',password:e.PGPASSWORD,database:'factory_test_db',ssl:false,max:2,connectionTimeoutMillis:3000,statement_timeout:12000});
  store=new PostgresStore({pool,normalizeState:d.normalizeDeliveryFailures});
  const policy={repository:'fixture/local',baseCommit,allowedPaths:['add.mjs'],testPlanId:'public-add-v1',expiresAt:Date.now()+300000,limits:{maxAttempts:1,maxReviewAttempts:1,deadlineMs:120000,maxPatchBytes:4096}};
  const intake=createTaskIntake({store,enqueueSpec:d.enqueueSpec,policy});
  await intake({id,goal,repository:policy.repository,baseCommit,allowedPaths:policy.allowedPaths,testPlanId:policy.testPlanId});
  const spec=await store.transact(s=>{
   const task=s.tasks.find(t=>t.id===id);if(!task||task.state!=='queued')throw Error('pilot task not queued');
   // D claim sees only this explicitly created fixture; never consume older queued tasks.
   s.attempts??=[];const scoped={...s,tasks:[task],attempts:s.attempts};
   lease=l.claim(scoped,'dev',owner,Date.now(),180000,1);
   if(lease?.id!==id)throw Error('pilot claim failed');
   return structuredClone(s.specs[id]);
  });
  console.log('CLAIMED',id,'running',lease.attemptId);
  let generation;
  const generate=async({source:input,signal})=>{
   if(generation||input!==source)throw Error('single public fixture generation only');
   generation={attempted:true};
   const res=await fetch('https://openrouter.ai/api/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+e.OPENROUTER_API_KEY,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),body:JSON.stringify({model,messages:[{role:'user',content:goal+'\n'+source}],max_tokens:512,stream:false,provider:{allow_fallbacks:false,max_price:{prompt:0,completion:0,request:0,image:0,audio:0}},usage:{include:true}})});
   if(!res.ok)throw Error('provider HTTP '+res.status);
   const raw=await res.text();if(Buffer.byteLength(raw)>262144)throw Error('provider response limit');
   const data=JSON.parse(raw),c=data.choices?.[0],m=c?.message;
   if(data.error||data.model!==model||typeof data.id!=='string'||data.usage?.cost!==0||c?.finish_reason!=='stop'||m?.role!=='assistant'||typeof m.content!=='string'||m.tool_calls?.length||m.function_call)throw Error('provider evidence unverified');
   // Deliberately narrow grammar: no arbitrary model code can execute in this pilot.
   if(!/^\s*export\s+function\s+add\s*\(\s*a\s*,\s*b\s*\)\s*\{\s*return\s+a\s*\+\s*b\s*;?\s*\}\s*$/.test(m.content))throw Error('candidate outside public fixture grammar');
   generation={model,id:data.id,cost:0};return m.content+'\n';
  };
  const isolated=createProjectRunner({store,taskId:id,attemptId:lease.attemptId,leaseToken:lease.token,owner,imageDigest:digest,resourceApi:d});
  const persist=async event=>store.transact(s=>{const t=s.tasks.find(x=>x.id===id);if(t?.state!=='running'||t.token!==lease.token||t.expiresAt<=Date.now())throw Error('stale lease');s.repositoryEvidence??=[];s.repositoryEvidence.push({taskId:id,attemptId:lease.attemptId,at:Date.now(),...event});});
  const artifact=await repairRepository({spec,attemptId:lease.attemptId,repositoryPath:repo,root,generate,runProject:async input=>{const staged=await stageProject(input.workspace,input.signal);try{const result=await isolated({...input,workspace:staged.workspace});if(result.runtime!=='docker'||result.imageDigest!==digest||result.commands.some(c=>[125,126,127].includes(c.exitCode)))throw Error('sandbox infrastructure failure');return result;}finally{await staged.cleanup();}},testPlan:{id:policy.testPlanId,commands:[{argv:['node','test.mjs'],cwd:'.'}]},runnerLimits:{timeoutMs:25000,memoryMb:128,cpus:0.5,pids:32,maxOutputBytes:65536},onEvidence:async({phase,result})=>{await persist({phase,runtime:result.runtime,imageDigest:digest,commands:result.commands.map(c=>({exitCode:c.exitCode,stdoutSha256:hash(c.stdout),stderrSha256:hash(c.stderr)}))});console.log('PHASE',phase,result.commands.map(c=>c.exitCode).join(','));}});
  await persist({phase:'candidate-ready',generation,patchSha256:JSON.parse(artifact).patchSha256,candidateTree:JSON.parse(artifact).candidateTree});
  await store.transact(s=>l.submit(s,id,lease.token,artifact,Date.now()));
  console.log('REVIEW',id,'cost USD 0; independent F and GitHub delivery pending');
 }catch(err){if(store&&lease&&failExecution){try{await store.transact(s=>failExecution(s,id,lease.token,Date.now()));}catch{console.error('state reconciliation required');}}throw err;}
 finally{try{if(store)await store.close();else await pool?.end();}finally{rmSync(dir,{recursive:true,force:true});}}
}
main().catch(e=>{console.error('Worker pilot stopped:',e?.message?.startsWith('provider HTTP ')?e.message:'inspect preflight, task state and sandbox evidence; do not automatically retry');process.exitCode=1;});
