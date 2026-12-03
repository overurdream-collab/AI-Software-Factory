import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {mkdir,readFile,lstat,writeFile,rename} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {SQLiteStore} from '../../src/sqlite-store.mjs';
import {deliverDurable,githubRemote,prepareRemotePatch,validateArtifact} from '../../src/github-delivery.mjs';
import {git} from '../../src/workspace.mjs';
import {enqueue} from '../../src/intake.mjs';
import {claim,submit} from '../../src/leases.mjs';
import {withHeartbeat} from '../../src/heartbeat.mjs';
import {reserveReview,finishReview} from '../../src/review-lease.mjs';
import {verifyRepositoryArtifact} from '../../scripts/acceptance.mjs';

const REPOSITORY='overurdream-collab/AI-Software-Factory';
const VERIFIER='app-independent-F';
const CHECK='Factory unified independent acceptance';
const hash=x=>createHash('sha256').update(x).digest('hex');
const oid=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const limits={timeoutMs:60000,memoryMb:256,cpus:1,pids:64,maxOutputBytes:262144};
async function readContext(checkpointPath){
 if(!isAbsolute(checkpointPath??''))throw Error('absolute trusted checkpoint required');
 const contextPath=join(checkpointPath,'context.json'),databasePath=join(checkpointPath,'state.sqlite');
 for(const [path,max] of [[checkpointPath,0],[contextPath,1024*1024],[databasePath,16*1024*1024]]){
  const info=await lstat(path);
  if(info.isSymbolicLink()||(max? !info.isFile()||info.size>max:!info.isDirectory()))throw Error('invalid checkpoint path');
 }
 const context=JSON.parse(await readFile(contextPath,'utf8'));
 if(context.spec?.repository!==REPOSITORY||context.sourceRevision!==context.spec?.baseCommit||
    !oid(context.sourceRevision)||!digest(context.artifactSha256)||
    !/^sha256:[a-f0-9]{64}$/.test(context.imageDigest??'')||
    typeof context.baseBranch!=='string'||!context.baseBranch||context.baseBranch.length>200||
    !/^[-\w./]+$/.test(context.baseBranch)||context.baseBranch.includes('..'))throw Error('invalid checkpoint context');
 return {context,databasePath};
}
async function approved(store,context){
 return store.transact(state=>{
  const spec=state.specs?.[context.spec.id],task=state.tasks.find(t=>t.id===context.spec.id);
  if(!spec||spec.testPlanId!=='task-app-v1'||JSON.stringify(spec.allowedPaths)!==JSON.stringify(['fixtures/app-pilot/server.mjs'])||
     !isDeepStrictEqual(spec,context.spec)||task?.state!=='accepted'||
     typeof task.artifact!=='string'||hash(task.artifact)!==context.artifactSha256)throw Error('accepted checkpoint mismatch');
  const artifact=JSON.parse(task.artifact);
  if(JSON.stringify(artifact)!==JSON.stringify(context.artifact))throw Error('checkpoint artifact mismatch');
  const review=state.attempts?.find(r=>r.taskId===spec.id&&r.attemptId===artifact.attemptId&&r.phase==='review'&&r.state==='passed'&&
   r.owner===VERIFIER&&r.artifactSha256===context.artifactSha256);
  if(!review)throw Error('independent acceptance missing');
  const evidence=JSON.parse(review.evidence);
  validateArtifact(spec,artifact,evidence);
  if(evidence.version!==1||evidence.verifierId!==VERIFIER||evidence.kind!=='acceptance'||evidence.runtime!=='docker'||
     evidence.imageDigest!==context.imageDigest||!evidence.commands?.length||
     evidence.commands.some(c=>c.status!=='passed'||c.exitCode!==0)||
     !Number.isSafeInteger(evidence.tests?.passed)||evidence.tests.passed<1||
     evidence.tests.total!==evidence.tests.passed||evidence.tests.failed!==0||evidence.tests.skipped!==0||evidence.tests.todo!==0)
   throw Error('independent acceptance invalid');
  const browser=context.browserAcceptance;
  if(browser?.version!==1||browser.passed!==true||browser.testedTree!==artifact.candidateTree||
     browser.patchSha256!==artifact.patchSha256||browser.verifierId!=='app-browser-F'||browser.imageDigest!==context.imageDigest||
     browser.tests?.total!==4||browser.tests.passed!==4||browser.tests.failed!==0||browser.tests.skipped!==0||
     !state.browserAcceptances?.some(r=>r.owner==='app-browser-F'&&r.state==='passed'&&r.artifactSha256===context.artifactSha256&&
       typeof r.evidence==='string'&&hash(r.evidence)===hash(JSON.stringify(browser))))throw Error('independent browser acceptance missing');
  return {spec,artifact,evidence};
 });
}
async function saveReceipt(path,receipt){
 const temp=join(path,'delivery-receipt-'+randomUUID()+'.tmp');
 await writeFile(temp,JSON.stringify(receipt,null,2)+'\n',{mode:0o600,flag:'wx'});
 await rename(temp,join(path,'delivery-receipt.json'));
 return receipt;
}
async function publishCheck({token,head,evidence,fetchImpl=fetch,runId}){
 if(evidence.testedCommit!==head||!evidence.passed)throw Error('exact head acceptance failed');
 const response=await fetchImpl('https://api.github.com/repos/'+REPOSITORY+'/check-runs',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,
   Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},
  body:JSON.stringify({name:CHECK,head_sha:head,status:'completed',conclusion:'success',
   ...(runId&&/^\d+$/.test(runId)?{details_url:'https://github.com/'+REPOSITORY+'/actions/runs/'+runId}:{}),
   output:{title:'Independent verification of the exact delivery head',summary:JSON.stringify({testedCommit:head,
    candidateTree:evidence.candidateTree,patchSha256:evidence.patchSha256,tests:evidence.tests})}})
 });
 if(!response.ok)throw Error('check publication HTTP '+response.status);
 const result=await response.json();
 if(result.head_sha!==head||!result.id)throw Error('published check identity mismatch');
 return result.id;
}
async function verifyRemoteHead({store,spec,artifact,context,repositoryPath,checkpointPath,head}){
 const origin=(await git(repositoryPath,['config','--local','--get','remote.origin.url'])).trim();
 if(!['https://github.com/'+REPOSITORY,'https://github.com/'+REPOSITORY+'.git'].includes(origin))throw Error('delivery checkout origin mismatch');
 await git(repositoryPath,['fetch','--no-tags','origin',head]);
 if((await git(repositoryPath,['rev-parse',head+'^{commit}'])).trim()!==head)throw Error('fetched head mismatch');
 const auditId='unified-head-'+spec.id+'-'+head, auditRole='audit-'+hash(auditId).slice(0,24);
 const prior=await store.transact(s=>s.tasks.find(t=>t.id===auditId));
 if(prior?.state==='accepted')return JSON.parse(prior.artifact);
 await store.transact(s=>{if(!s.tasks.some(t=>t.id===auditId))enqueue(s,[{id:auditId,role:auditRole,goal:'Verify exact delivery head',deps:[]}]);});
 const task=await store.transact(s=>claim(s,auditRole,'unified-head-F',Date.now(),60000,3));
 // Reuse a passed exact-head audit; an uncertain active lease must expire.
 // A restart never overwrites another verifier's live lease.
 if(!task||task.id!==auditId)throw Error('head verification lease unavailable');
 const verdict=await withHeartbeat({store,task,owner:task.worker,clock:Date.now,ttl:60000,deadlineMs:120000,
  operation:(_task,signal)=>verifyRepositoryArtifact({spec,artifact:JSON.stringify(artifact),repositoryPath,
   root:join(checkpointPath,'delivery-work'),store,attemptId:artifact.attemptId,runnerTaskId:task.id,
   runnerAttemptId:task.attemptId,leaseToken:task.token,owner:task.worker,imageDigest:context.imageDigest,
   runnerLimits:limits,signal,testedCommit:head,logRoot:join(checkpointPath,'head-logs')})});
 await store.transact(s=>{
  submit(s,task.id,task.token,verdict.evidence,Date.now());
  const reservation=reserveReview(s,auditRole,'unified-head-evidence-review',Date.now(),60000,task.id,2);
  if(!reservation)throw Error('head evidence review unavailable');
  finishReview(s,task.id,reservation.reviewToken,Date.now(),verdict.passed,verdict.evidence,3);
 });
 if(!verdict.passed)throw Error('exact remote head rejected');
 return JSON.parse(verdict.evidence);
}

// Dependency injection is for component tests. Production callback below uses the
// fixed independent verifier and allowlisted GitHub remote, never candidate hooks.
export function createCheckpointDelivery({remoteFactory=githubRemote,prepareFactory=prepareRemotePatch,
 verifyHead=verifyRemoteHead,checkPublisher=publishCheck,sourceHead=async path=>{if(await git(path,['status','--porcelain','--untracked-files=no']))throw Error('trusted delivery source is dirty');return (await git(path,['rev-parse','HEAD'])).trim();}}={}){
 return async function deliverCheckpoint({checkpointPath,repositoryPath,token,runId,expectedArtifactSha256,expectedCandidateTree}){
  if(!isAbsolute(repositoryPath??''))throw Error('absolute trusted repository required');
  const {context,databasePath}=await readContext(checkpointPath);
  if(await sourceHead(repositoryPath)!==context.sourceRevision)throw Error('delivery source revision mismatch');
  const store=new SQLiteStore(databasePath);
  try{
   const {spec,artifact,evidence}=await approved(store,context);
   if(expectedArtifactSha256!==undefined&&expectedArtifactSha256!==context.artifactSha256||
      expectedCandidateTree!==undefined&&expectedCandidateTree!==artifact.candidateTree)throw Error('manager artifact binding mismatch');
   const base={version:1,observedAt:new Date().toISOString(),repository:REPOSITORY,taskId:spec.id,baseCommit:spec.baseCommit,candidateTree:artifact.candidateTree,
    artifactSha256:context.artifactSha256,patchSha256:artifact.patchSha256,independentAccepted:true,tests:evidence.tests,merged:false,published:false};
   if(typeof token!=='string'||!token)return saveReceipt(checkpointPath,{...base,status:'accepted-awaiting-delivery',reason:'trusted-github-write-credential-unavailable'});
   await mkdir(join(checkpointPath,'delivery-work'),{recursive:true,mode:0o700});
   const remote=remoteFactory({token,allowlist:[REPOSITORY]}),prepare=prepareFactory({remote,repositoryPath,root:join(checkpointPath,'delivery-work')});
   const args={store,taskId:spec.id,owner:'unified-C',ttlMs:300000,allowlist:[REPOSITORY],approvedVerifierIds:[VERIFIER],
    remote,prepare,baseBranch:context.baseBranch,requiredChecks:[CHECK]};
   let delivery=await deliverDurable(args);
   if(delivery?.state!=='delivered'){
    if(delivery?.state!=='pending'||!oid(delivery.commitSha))throw Error('delivery pending identity missing');
    const headEvidence=await verifyHead({store,spec,artifact,context,repositoryPath,checkpointPath,head:delivery.commitSha});
    validateArtifact(spec,artifact,headEvidence);
    if(headEvidence.testedCommit!==delivery.commitSha||headEvidence.verifierId!=='unified-head-F'||headEvidence.runtime!=='docker'||
       headEvidence.imageDigest!==context.imageDigest||headEvidence.passed!==true||headEvidence.tests?.failed!==0||
       headEvidence.tests?.skipped!==0||headEvidence.tests?.passed!==evidence.tests.passed)throw Error('head verification identity mismatch');
    await checkPublisher({token,head:delivery.commitSha,evidence:headEvidence,runId});
    delivery=await deliverDurable(args);
   }
   if(delivery?.state!=='delivered'||delivery.checkedCommit!==delivery.commitSha)throw Error('delivery checks pending');
   // A durable historical receipt is not permission to claim a moved PR is still current.
   if(await remote.ref(REPOSITORY,context.baseBranch)!==spec.baseCommit||
      await remote.ref(REPOSITORY,delivery.branch)!==delivery.commitSha)throw Error('delivered branch identity changed');
   const current=await remote.findPRs({repository:REPOSITORY,branch:delivery.branch,baseBranch:context.baseBranch});
   if(current.length!==1||current[0].number!==delivery.prNumber||current[0].state!=='open'||current[0].head!==delivery.commitSha||
      current[0].base!==spec.baseCommit||current[0].headBranch!==delivery.branch||current[0].baseBranch!==context.baseBranch||current[0].repository!==REPOSITORY)
    throw Error('delivered PR identity changed');
   const checks=(await remote.checks(REPOSITORY,delivery.commitSha)).filter(c=>c.name===CHECK&&c.sha===delivery.commitSha);
   if(checks.length!==1||checks[0].conclusion!=='success'||!delivery.checkRunIds.includes(checks[0].id))throw Error('delivered head check changed');
   return saveReceipt(checkpointPath,{...base,status:'delivered',delivery,published:true});
  }finally{store.close();}
 };
}
export const deliverCheckpoint=createCheckpointDelivery();
export function createDeliveryCallback({repositoryPath,token,runId}={}){
 return async({orderId,artifacts})=>{
  if(!Array.isArray(artifacts)||artifacts.length!==1)throw Error('GitHub delivery requires one approved repository artifact');
  const proof=artifacts[0],evidence=proof.evidence??proof;
  if(evidence.independentAccepted!==true||!isAbsolute(evidence.checkpointPath??''))throw Error('approved durable checkpoint required');
  const result=await deliverCheckpoint({checkpointPath:evidence.checkpointPath,repositoryPath,token,runId,expectedArtifactSha256:evidence.artifactSha256,expectedCandidateTree:evidence.candidateTree});
  if(result.artifactSha256!==evidence.artifactSha256||result.candidateTree!==evidence.candidateTree)throw Error('manager artifact binding mismatch');
  return {...result,orderId,method:'github-pull-request'};
 };
}
