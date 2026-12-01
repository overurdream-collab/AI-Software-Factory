import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,realpath} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {enqueueSpec} from '../src/attempt-store.mjs';
import {claim,submit,failExecution} from '../src/leases.mjs';
import {reserveReview,finishReview} from '../src/review-lease.mjs';
import {withHeartbeat} from '../src/heartbeat.mjs';
import {executeLiveRepository} from '../src/repository-worker.mjs';
import {git} from '../src/workspace.mjs';
import {createReconciler} from '../src/reconciler.mjs';
import {reconcileWorkspaces} from '../src/workspace-registry.mjs';
import {deliverDurable,githubRemote} from '../src/github-delivery.mjs';
import {verifyP3Evidence} from './p3-independent-acceptance.mjs';

export const REPOSITORY='overurdream-collab/AI-Software-Factory';
export const REPAIR_BASE='4ea4d40ad36739b6d5131a645df1adf3b177c3ca';
export const BASE_BRANCH='coord/p3-closeout-v1';
export const MODEL='qwen2.5-coder:1.5b';
export const MODEL_DIGEST='d7372fd828518a4d38b1eb196c673c31a85f2ed302b3d1e406c4c2d1b64a0668';
export const MODE='repair-review-reconcile-existing-prs';
const VERIFIER='p3-independent-F';
const hash=x=>createHash('sha256').update(x).digest('hex');
const exec=promisify(execFile);
const oid=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const definitions=[
 ['clamp','fixtures/p2-clamp/clamp.mjs','fixtures/p2-clamp/checks.mjs',
  'Fix clamp(value, lower, upper) to enforce BOTH bounds: return lower below the lower bound, upper above the upper bound, and the original value inside the interval. Preserve the named ES module export clamp.'],
 ['sum','fixtures/p3-sum/sum.mjs','fixtures/p3-sum/checks.mjs',
  'Fix sum(values) so every numeric element contributes exactly once, including the first and last; return zero for an empty array. Preserve the named ES module export sum.']
];
const expectedPRs={clamp:28,sum:29};

/** Public metadata only. Never forwards credentials, follows redirects or writes. */
async function proxyAwarePublicMetadata(url,options){
 // Official Node 22.16 fetch does not honor the managed HTTPS proxy. curl does;
 // disable user curl config and never accept caller-provided credential headers.
 const {stdout}=await exec('curl',['-q','--silent','--show-error','--request','GET','--proto','=https',
  '--connect-timeout','10','--max-time','15','--header','Accept: application/vnd.github+json',
  '--header','X-GitHub-Api-Version: 2022-11-28','--write-out','\n%{http_code}',url],
  {signal:options.signal,timeout:17000,maxBuffer:1048576});
 const boundary=stdout.lastIndexOf('\n'),status=Number(stdout.slice(boundary+1));
 assert.ok(boundary>=0&&Number.isInteger(status)&&status>=100&&status<=599,'invalid public HTTPS response');
 const body=stdout.slice(0,boundary);return {status,ok:status>=200&&status<300,json:async()=>JSON.parse(body)};
}
export function publicReadOnlyFetch({fetchImpl=proxyAwarePublicMetadata,maxRequests=48,onRequest=()=>{}}={}){
 assert.equal(typeof fetchImpl,'function');assert.ok(Number.isSafeInteger(maxRequests)&&maxRequests>0&&maxRequests<=64);
 let requests=0;
 return async(url,options={})=>{
  const parsed=new URL(url),method=(options.method??'GET').toUpperCase();
  assert.equal(method,'GET','trial GitHub adapter is read-only');
  assert.equal(options.body,undefined,'trial GitHub adapter cannot send a body');
  assert.equal(parsed.origin,'https://api.github.com','trial GitHub origin is fixed');
  assert.equal(parsed.username,'');assert.equal(parsed.password,'');assert.equal(parsed.hash,'');
  const prefix='/repos/'+REPOSITORY+'/';
  assert.ok(parsed.pathname.startsWith(prefix),'trial repository is fixed');
  const path=decodeURIComponent(parsed.pathname.slice(prefix.length));
  assert.ok(!path.split('/').some(s=>s==='.'||s==='..'||!s),'invalid GitHub metadata path');
  assert.ok(/^git\/ref\/heads\/.+/.test(path)||/^git\/commits\/[a-f0-9]{40}$/.test(path)||path==='pulls'||/^commits\/[a-f0-9]{40}\/check-runs$/.test(path),'trial endpoint is not approved');
  assert.ok([...parsed.searchParams.keys()].every(k=>['state','head','per_page','page','filter'].includes(k)),'trial query is not approved');
  assert.ok(++requests<=maxRequests,'public GitHub request budget exceeded');
  onRequest({method,path:parsed.pathname,request:requests});
  return fetchImpl(parsed.href,{method:'GET',redirect:'error',signal:options.signal,
   headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});
 };
}

const redact=value=>{
 if(Array.isArray(value))return value.map(redact);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!['token','leaseToken','reviewToken','Authorization','GITHUB_TOKEN'].includes(k)).map(([k,v])=>[k,redact(v)]));
 return value;
};
async function atomicJSON(path,value){
 const temporary=path+'.'+randomUUID()+'.tmp';
 await writeFile(temporary,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});await rename(temporary,path);
}

async function recordReviews(store,checkpoint,report){
 assert.equal(report.passed,true);assert.equal(report.results.length,2);
 for(const e of report.results)await store.transact(s=>{
  const t=s.tasks.find(t=>t.id===e.taskId),original=checkpoint.tasks.find(t=>t.id===e.taskId);
  assert.ok(t&&original);assert.equal(hash(t.artifact),hash(original.artifact));
  const a=JSON.parse(t.artifact);
  for(const key of ['taskId','attemptId','repository','baseCommit','patchSha256','candidateTree'])assert.equal(e[key],a[key]);
  assert.equal(e.verifierId,VERIFIER);assert.equal(e.passed,true);
  const reservation=reserveReview(s,'dev',VERIFIER,Date.now(),60000,t.id,3);assert.ok(reservation);
  assert.equal(finishReview(s,t.id,reservation.reviewToken,Date.now(),true,JSON.stringify(e),2),'accepted');
 });
}

export async function runSoakCycle({state,repositoryPath,imageDigest,port=11434,signal}){
 assert.match(imageDigest,/^sha256:[a-f0-9]{64}$/);assert.ok(Number.isInteger(port)&&port>=1&&port<=65535);
 const repo=await realpath(resolve(repositoryPath));const root=resolve(state);
 assert.ok(root!==repo&&!root.startsWith(repo+sep),'cycle state must be outside control repository');
 await mkdir(root,{recursive:true,mode:0o700});assert.equal(await realpath(root),root,'cycle state cannot be a symlink');
 const resultPath=join(root,'result.json');
 try{
  const retained=JSON.parse(await readFile(resultPath,'utf8'));
  assert.equal(retained.mode,MODE);assert.equal(retained.repairBase,REPAIR_BASE);
  return {...retained,reusedCompletedCycle:true};
 }catch(e){if(e.code!=='ENOENT')throw e;}
 await writeFile(join(root,'cycle-owner.json'),JSON.stringify({version:1,pid:process.pid,nonce:randomUUID(),startedAt:new Date().toISOString()})+'\n',{flag:'wx',mode:0o600});
 const startedAt=new Date().toISOString(),started=performance.now(),store=new SQLiteStore(join(root,'state.sqlite'));
 let phase='preflight',metadata,sourceCommit,controlProvenance,evidence,finalResult,githubRequests=0;
 const work=join(root,'work');await mkdir(work,{recursive:true});
 const snapshot=()=>store.transact(s=>redact(structuredClone(s)));
 try{
  assert.equal(await store.transact(s=>s.tasks.length),0,'partial cycle requires explicit recovery; never silently regenerate');
  sourceCommit=(await git(repo,['rev-parse','HEAD'])).trim();assert.ok(oid(sourceCommit));
  const status=await git(repo,['status','--porcelain']);
  controlProvenance={workingTreeClean:status==='',statusSha256:hash(status),cycleScriptSha256:hash(await readFile(fileURLToPath(import.meta.url)))};
  assert.equal((await git(repo,['rev-parse',REPAIR_BASE])).trim(),REPAIR_BASE);
  const localJSON=async path=>{
   const response=await fetch('http://127.0.0.1:'+port+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
   assert.equal(response.ok,true,'local inference metadata unavailable');return response.json();
  };
  const [version,tags]=await Promise.all([localJSON('/api/version'),localJSON('/api/tags')]);
  assert.equal(version.version,'0.40.18');assert.ok(tags.models.some(m=>(m.name===MODEL||m.model===MODEL)&&m.digest===MODEL_DIGEST),'installed model digest mismatch');
  metadata={serverVersion:version.version,model:MODEL,modelDigest:MODEL_DIGEST,port};
  for(const [id,path,,goal] of definitions)await store.transact(s=>enqueueSpec(s,{
   version:1,id,role:'dev',deps:[],repository:REPOSITORY,baseCommit:REPAIR_BASE,allowedPaths:[path],
   goal:goal+' Return only complete JavaScript source. Do not change tests.',testPlanId:'p3-'+id,
   limits:{maxAttempts:2,maxReviewAttempts:3,deadlineMs:300000,maxPatchBytes:16384}
  }));
  phase='live-repairs';
  const outcomes=await Promise.allSettled(definitions.map(async(_,index)=>{
   const owner='g5-soak-B-'+(index+1),task=await store.transact(s=>claim(s,'dev',owner,Date.now(),15000,2));assert.ok(task);
   const spec=await store.transact(s=>s.specs[task.id]),row=definitions.find(x=>x[0]===task.id);
   const workerRoot=join(work,owner);await mkdir(workerRoot,{recursive:true});
   try{
    const artifact=await withHeartbeat({store,task,owner,clock:Date.now,ttl:15000,deadlineMs:300000,signal,
     operation:(_task,active)=>executeLiveRepository({spec,attemptId:task.attemptId,leaseToken:task.token,owner,store,repositoryPath:repo,root:workerRoot,
      testPlan:{id:spec.testPlanId,commands:[{argv:['node','--test','--test-reporter=tap',row[2]],cwd:'.'}]},
      runnerLimits:{timeoutMs:60000,memoryMb:256,cpus:1,pids:64,maxOutputBytes:262144},imageDigest,
      providerConfig:{model:MODEL,port,timeoutMs:180000},approvedRepositories:[REPOSITORY],signal:active})});
    await store.transact(s=>submit(s,task.id,task.token,artifact,Date.now()));
    await assert.rejects(store.transact(s=>submit(s,task.id,task.token,artifact,Date.now())),/invalid or expired lease/);
   }catch(error){await store.transact(s=>failExecution(s,task.id,task.token,Date.now()));throw error;}
  }));
  assert.ok(outcomes.every(r=>r.status==='fulfilled'),'one or more live repairs failed');
  evidence=await store.transact(s=>({version:1,passed:true,kind:'g5-soak-live-pair',sourceCommit,controlProvenance,baseCommit:REPAIR_BASE,imageDigest,
   model:MODEL,digest:MODEL_DIGEST,serverVersion:metadata.serverVersion,staleRejected:true,
   staleRejectionScope:'repeat submission after actual successful submission; no crash injection in this cycle',
   tasks:s.tasks.map(({id,state,artifact})=>({id,state,artifact})),attempts:s.attempts.map(({token,...a})=>a),events:s.repositoryEvidence,
   resources:(s.resources??[]).map(({leaseToken,...r})=>r)}));
  const evidenceFile=join(root,'evidence.json');await atomicJSON(evidenceFile,evidence);
  phase='independent-artifact-verification';
  const f=await verifyP3Evidence({evidenceFile,repositoryPath:repo,outputRoot:join(root,'f-acceptance'),expectedBase:REPAIR_BASE});
  await recordReviews(store,evidence,f);
  phase='read-only-pr-preflight';
  const remote=githubRemote({token:'public-read-only',allowlist:[REPOSITORY],fetchImpl:publicReadOnlyFetch({onRequest:()=>{githubRequests++;}})});
  assert.equal(await remote.ref(REPOSITORY,BASE_BRANCH),REPAIR_BASE,'existing delivery base moved');
  const heads={};
  for(const [id] of definitions){
   const spec=await store.transact(s=>s.specs[id]);
   const {deliveryKey}=await import('../src/github-delivery.mjs');
   const branch='factory/'+hash(deliveryKey(spec));
   const rows=await remote.findPRs({repository:REPOSITORY,branch,baseBranch:BASE_BRANCH});
   assert.equal(rows.length,1,'one existing reviewed PR is required');const pr=rows[0];
   assert.equal(pr.number,expectedPRs[id]);assert.equal(pr.state,'open');assert.equal(pr.repository,REPOSITORY);
   assert.equal(pr.baseBranch,BASE_BRANCH);assert.equal(pr.base,REPAIR_BASE);assert.equal(pr.headBranch,branch);assert.ok(oid(pr.head));
   const artifact=JSON.parse(evidence.tasks.find(t=>t.id===id).artifact),commit=await remote.commit(REPOSITORY,pr.head);
   assert.equal(commit.parent,REPAIR_BASE);assert.equal(commit.tree,artifact.candidateTree,'fresh repair differs from existing reviewed PR; credentials are required for new delivery');
   heads[id]=pr.head;
   // Public network fetch needs the managed host's HTTPS proxy/CA settings.
   // The workspace Git helper intentionally strips network configuration.
   const transportEnv={PATH:process.env.PATH,HOME:'/nonexistent',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'};
   for(const key of ['HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NO_PROXY','https_proxy','http_proxy','all_proxy','no_proxy','SSL_CERT_FILE','SSL_CERT_DIR','GIT_SSL_CAINFO'])if(process.env[key])transportEnv[key]=process.env[key];
   await exec('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','credential.helper=','fetch','--no-tags','https://github.com/'+REPOSITORY+'.git',
    'refs/heads/'+branch+':refs/heads/g5-soak-head-'+pr.head],{cwd:repo,env:transportEnv,signal,timeout:30000,maxBuffer:1048576});
   assert.equal((await git(repo,['rev-parse','refs/heads/g5-soak-head-'+pr.head],signal)).trim(),pr.head);
  }
  phase='independent-exact-head-verification';
  const headReport=await verifyP3Evidence({evidenceFile,repositoryPath:repo,outputRoot:join(root,'f-head-acceptance'),expectedBase:REPAIR_BASE,testedCommits:heads});
  assert.equal(headReport.passed,true);
  phase='read-only-durable-reconciliation';const deliveries=[];
  for(const [id] of definitions){
   const args={store,taskId:id,owner:'g5-soak-C-read-only',allowlist:[REPOSITORY],approvedVerifierIds:[VERIFIER],remote,
    prepare:async()=>{throw Error('read-only trial cannot create a commit or PR');},baseBranch:BASE_BRANCH,requiredChecks:['Factory P3 independent acceptance']};
   const delivered=await deliverDurable(args);assert.equal(delivered?.state,'delivered');assert.equal(delivered.checkedCommit,heads[id]);
   const replay=await deliverDurable(args);assert.equal(replay.prNumber,delivered.prNumber);assert.equal(replay.commitSha,delivered.commitSha);
   deliveries.push({...delivered,reconciledExistingPR:true,newPRCreated:false,replayVerified:true});
  }
  phase='cleanup';await createReconciler({store})();
  const workspaceCleanup=await reconcileWorkspaces({store,allowedRoots:[work]});assert.ok(!workspaceCleanup.some(r=>r.status==='blocked'));
  const saved=await snapshot();assert.ok((saved.resources??[]).every(r=>r.cleanedAt!==undefined));
  assert.ok((saved.workspaceRegistry??[]).every(r=>r.status==='cleaned'));
  finalResult={version:1,mode:MODE,passed:true,sourceCommit,controlProvenance,repairBase:REPAIR_BASE,imageDigest,provider:metadata,
   startedAt,finishedAt:new Date().toISOString(),elapsedMs:Math.floor(performance.now()-started),githubRequests,
   tasks:saved.tasks.map(({id,state,attemptId,attempts})=>({id,state,attemptId,attempts})),deliveries,
   independentArtifactTests:f.results.map(({taskId,tests})=>({taskId,tests})),independentHeadTests:headReport.results.map(({taskId,testedCommit,tests})=>({taskId,testedCommit,tests})),
   newPullRequestsCreated:0,githubWriteOperations:0,continuous24HoursVerified:false,
   scope:'One actual local repair/review cycle followed by read-only reconciliation of existing reviewed PRs. This is not new GitHub delivery, a real external project or 24-hour acceptance.'};
  await atomicJSON(resultPath,finalResult);return finalResult;
 }catch(error){
  const http=/^GitHub HTTP ([0-9]{3})$/.exec(error.message??'');
  finalResult={version:1,mode:MODE,passed:false,sourceCommit,controlProvenance,repairBase:REPAIR_BASE,imageDigest,provider:metadata,
   startedAt,finishedAt:new Date().toISOString(),elapsedMs:Math.floor(performance.now()-started),phase,githubRequests,
   error:{name:error.name,code:'cycle-requires-reconciliation',...(typeof error.code==='string'?{causeCode:error.code}:{}),...(http?{httpStatus:Number(http[1])}:{})},newPullRequestsCreated:0,githubWriteOperations:0,continuous24HoursVerified:false};
  await atomicJSON(resultPath,finalResult);throw Error('G5 soak cycle failed at '+phase+'; inspect retained result.json');
 }finally{
  await atomicJSON(join(root,'state-sanitized.json'),await snapshot());store.close();
 }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),options={};
 for(let i=0;i<args.length;i+=2){assert.ok(['--state','--repository','--image','--port'].includes(args[i])&&args[i+1]);options[args[i].slice(2)]=args[i+1];}
 assert.ok(options.state&&options.repository&&options.image,'usage: node scripts/g5-soak-cycle.mjs --state ABS_DIR --repository ABS_REPO --image sha256:DIGEST [--port N]');
 const controller=new AbortController();const stop=()=>controller.abort(Error('trial cycle stopped'));
 process.once('SIGTERM',stop);process.once('SIGINT',stop);
 try{const result=await runSoakCycle({state:options.state,repositoryPath:options.repository,imageDigest:options.image,port:options.port===undefined?11434:Number(options.port),signal:controller.signal});
  console.log(JSON.stringify({mode:result.mode,passed:result.passed,repairBase:result.repairBase,newPullRequestsCreated:0,githubWriteOperations:0}));
 }finally{process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);}
}
