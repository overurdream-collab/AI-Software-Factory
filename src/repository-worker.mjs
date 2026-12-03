import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createWorkspace,git,sourceFile,safePath,oid} from './workspace.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
// TAP is untrusted. It may only select a fixed, operator-authored hint;
// raw TAP, assertion values and candidate output never enter the model prompt.
export function selectAssertionHints(tap, byCase, map){
 if(typeof tap!=='string'||!Array.isArray(byCase)||!map)return [];
 const allowed=new Set(byCase);
 return tap.split(/(?=^not ok [1-9][0-9]? - )/m).flatMap(block=>{
  const match=/^not ok ([1-9][0-9]?) - /.exec(block);
  const n=Number(match?.[1]);
  if(!allowed.has(n)||!Object.hasOwn(map,n))return [];
  const found=/^\s+at TestContext\.<anonymous> \(file:\/\/[^\r\n()]*\/fixtures\/app-pilot\/checks\.mjs:([0-9]{1,3}):[0-9]{1,3}\)\s*$/m.exec(block);
  const key=found?.[1];
  return key&&Object.hasOwn(map[n],key)?[map[n][key]]:[];
 }).slice(0,7);
}
// All dependencies except generate are operator supplied; runProject must be E's isolated runner in live mode.
export async function repairRepository({spec,attemptId,repositoryPath,root,generate,runProject,testPlan,runnerLimits,signal,onEvidence=async()=>{},onArtifact=async()=>{},workspaceContext}){
 if(spec?.version!==1||spec.role!=='dev'||!oid(spec.baseCommit)||!spec.id||!attemptId||!/^[-\w.]+\/[-\w.]+$/.test(spec.repository)||!Array.isArray(spec.allowedPaths)||spec.allowedPaths.length!==1||testPlan?.id!==spec.testPlanId||!Array.isArray(testPlan.commands)||!testPlan.commands.length)throw Error('invalid pilot specification');
 const path=safePath(spec.allowedPaths[0]),{maxAttempts,maxPatchBytes,deadlineMs}=spec.limits;
 if(!Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>10||!Number.isSafeInteger(maxPatchBytes)||maxPatchBytes<1||maxPatchBytes>262144||!Number.isSafeInteger(deadlineMs)||deadlineMs<1)throw Error('invalid limits');
 const deadline=AbortSignal.timeout(deadlineMs);signal=signal?AbortSignal.any([signal,deadline]):deadline;
 const commands=structuredClone(testPlan.commands);
 if(commands.some(c=>!Array.isArray(c.argv)||!c.argv.length||c.argv.some(a=>typeof a!=='string'||a.includes('\0'))||typeof c.cwd!=='string'||(c.cwd!=='.'&&!safePath(c.cwd))))throw Error('invalid test plan');
 const {workspace,cleanup}=await createWorkspace({root,repositoryPath,baseCommit:spec.baseCommit,signal,workspaceContext});
 let completedArtifact;
 try{
  const file=await sourceFile(workspace,path,signal);let source=await readFile(file,'utf8'),feedback='';
  let failedCases=[],assertionHints=[],bestScore=Infinity,bestSource=source;
  const run=async phase=>{
   signal.throwIfAborted();const result=await runProject({workspace,commands:structuredClone(commands),signal,limits:runnerLimits});signal.throwIfAborted();
   if(!Array.isArray(result?.commands)||result.commands.length!==commands.length||result.commands.some((c,i)=>JSON.stringify(c.argv)!==JSON.stringify(commands[i].argv)||c.cwd!==commands[i].cwd||!Number.isInteger(c.exitCode)))throw Error('incomplete runner evidence');
   if(Array.isArray(testPlan.feedbackByCase)&&result.commands.length===1){
    failedCases=[...new Set([...String(result.commands[0].stdout??'').matchAll(/^not ok ([1-9][0-9]?) - /gm)].map(m=>Number(m[1])).filter(n=>n<=testPlan.feedbackByCase.length))];
    assertionHints=selectAssertionHints(String(result.commands[0].stdout??''),failedCases,testPlan.feedbackByAssertion);
   }
   await onEvidence({phase,result,...(failedCases.length?{failedCases}:{})});return result.commands.every(c=>c.exitCode===0);
  };
  if(await run('baseline'))throw Error('baseline did not reproduce failure');
  if(await git(workspace,['status','--porcelain'],signal))throw Error('runner changed baseline');
  for(let n=1;n<=maxAttempts;n++){
   const goal=spec.goal+feedback;if(Buffer.byteLength(source)+Buffer.byteLength(goal)>65536)throw Error('input limit');
   const candidate=await generate({source,goal,signal});signal.throwIfAborted();
   if(typeof candidate!=='string'||!candidate.trim()||Buffer.byteLength(candidate)>65536)throw Error('invalid candidate');
   if(candidate===source){
    if(n===maxAttempts)throw Error('model repeatedly returned unchanged source');
    feedback='\nThe previous response returned the unchanged source. Generate the requested implementation; do not echo the input.';
    continue;
   }
   await writeFile(await sourceFile(workspace,path,signal),candidate);
   await git(workspace,['add','--',path],signal);
   const patch=await git(workspace,['diff','--cached','--binary','--no-ext-diff','--no-textconv',spec.baseCommit,'--'],signal);
   const changed=(await git(workspace,['diff','--cached','--name-only','-z',spec.baseCommit,'--'],signal)).split('\0').filter(Boolean);
   if(!patch||Buffer.byteLength(patch)>maxPatchBytes||changed.length!==1||changed[0]!==path)throw Error('patch scope or size');
   const candidateTree=(await git(workspace,['write-tree'],signal)).trim();
   const passed=await run('candidate-'+n);
   if((await git(workspace,['write-tree'],signal)).trim()!==candidateTree||await git(workspace,['diff','--name-only'],signal)||await git(workspace,['ls-files','--others','--exclude-standard'],signal))throw Error('runner changed candidate');
   if(passed){
    completedArtifact=JSON.stringify({version:2,kind:'repository-patch',taskId:spec.id,attemptId,repository:spec.repository,baseCommit:spec.baseCommit,patch,patchSha256:sha(patch),candidateTree,changedPaths:changed});
    await onArtifact(completedArtifact);
    return completedArtifact;
   }
   const score=failedCases.length||Infinity;
   const keepPrior=testPlan.retainBestCandidate===true&&score>bestScore;
   if(!keepPrior){
    source=candidate;bestSource=candidate;bestScore=score;
    feedback='\nPrevious candidate failed the operator test plan. Repair the failure without changing tests.';
    if(failedCases.length) feedback+=' Address these requirements: '+failedCases.map(n=>testPlan.feedbackByCase[n-1]).join('; ')+'.';
    if(assertionHints.length)feedback+=' Specific failed assertions: '+assertionHints.join('; ')+'.';
   }else{
    source=bestSource;
    feedback+=' Keep behavior that already passed; the latest replacement regressed additional checks, so work from the retained better candidate.';
   }
  }
  throw Error('repair attempts exhausted');
 }finally{await cleanup({artifact:completedArtifact,reason:completedArtifact?'completed-repair':'interrupted-or-failed-repair'});}
}

// Host-only adapter: use the real A/E factories after coordinator integration.
// The SQLite store is injected by D; no external operation runs inside transact.
export async function executeLiveRepository({spec,attemptId,leaseToken,owner,store,repositoryPath,root,testPlan,runnerLimits,imageDigest,providerConfig,approvedRepositories,signal,clock=Date.now}){
 if(!store||typeof store.transact!=='function'||!Array.isArray(approvedRepositories)||!approvedRepositories.includes(spec?.repository)||!attemptId||!leaseToken||!owner||!/^sha256:[a-f0-9]{64}$/.test(imageDigest))throw Error('invalid live execution authorization');
 const {ollamaGenerator}=await import('./ollama.mjs');
 const {createProjectRunner}=await import('./sandbox.mjs');
 if(typeof createProjectRunner!=='function')throw Error('E project runner not integrated');
 const generate=ollamaGenerator(providerConfig);
 const workspaceContext={store,taskId:spec.id,attemptId,leaseToken,owner,clock,root};
 const isolated=createProjectRunner({store,taskId:spec.id,attemptId,leaseToken,owner,clock,imageDigest});
 const persist=async event=>store.transact(state=>{
  const t=state.tasks.find(t=>t.id===spec.id&&t.attemptId===attemptId);
  if(!t||t.state!=='running'||t.token!==leaseToken||t.worker!==owner||t.expiresAt<=clock())throw Error('stale evidence lease');
  state.repositoryEvidence??=[];
  state.repositoryEvidence.push({version:1,taskId:spec.id,attemptId,repository:spec.repository,baseCommit:spec.baseCommit,at:clock(),...event});
 });
 const runProject=async input=>{
  const {stageProject}=await import('./workspace.mjs');
  const staged=await stageProject(input.workspace,input.signal,workspaceContext);
  try{
   const result=await isolated({...input,workspace:staged.workspace});
   if(result.runtime!=='docker'||result.imageDigest!==imageDigest)throw Error('unexpected runtime evidence');
   if(result.commands.some(c=>[125,126,127].includes(c.exitCode)))throw Error('sandbox infrastructure failure');
   return result;
  }finally{await staged.cleanup();}
 };
 await persist({phase:'started',model:providerConfig?.model??'qwen3:8b',imageDigest});
 try{
  const artifact=await repairRepository({spec,attemptId,repositoryPath,root,generate,runProject,testPlan,runnerLimits,signal,workspaceContext,onArtifact:async artifact=>{
   const p=JSON.parse(artifact);
   await persist({phase:'candidate-ready',artifact,patchSha256:p.patchSha256,candidateTree:p.candidateTree});
  },onEvidence:async({phase,result,failedCases})=>{
   // Candidate-controlled stdout/stderr may contain secrets or forged test counts.
   // Persist only fingerprints and command outcomes; F owns independent raw evidence.
   await persist({phase,...(failedCases?{failedCases}:{}),runtime:result.runtime,imageDigest:result.imageDigest,commands:result.commands.map(c=>({argv:c.argv,cwd:c.cwd,exitCode:c.exitCode,stdoutSha256:sha(c.stdout??''),stderrSha256:sha(c.stderr??'')}))});
  }});
  return artifact;
 }catch(error){
  // No exception text from untrusted project/model is persisted.
  await persist({phase:'blocked-or-failed'});throw error;
 }
}
