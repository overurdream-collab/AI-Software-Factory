import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,mkdirSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {enqueue} from '../src/intake.mjs';
import {claim,submit,failExecution} from '../src/leases.mjs';
import {withHeartbeat} from '../src/heartbeat.mjs';
import {createProjectRunner} from '../src/sandbox.mjs';
import {createReconciler} from '../src/reconciler.mjs';
import {createRegisteredWorkspace,reconcileWorkspaces} from '../src/workspace-registry.mjs';
export const ORIGINAL_BASE='353291288c07e937d41a67f2ea43bfd26c7697f2';
export const PLANS=Object.freeze({clamp:Object.freeze({source:'fixtures/p2-clamp/clamp.mjs',tests:10}),sum:Object.freeze({source:'fixtures/p3-sum/sum.mjs',tests:10})});
const sha=x=>createHash('sha256').update(x).digest('hex');
const oid=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const git=(cwd,args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','core.autocrlf=false',...args],{cwd,encoding:'utf8',timeout:30000,maxBuffer:1048576,env:{PATH:process.env.PATH,HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',LC_ALL:'C'}});
// Offline F audit owns only this random container name; it does not reconcile worker resources.
export function runNamedDocker(args,{invoke=spawnSync}={}){
 const name='factory-p3-f-'+randomUUID();
 try{return invoke('docker',['run','--name',name,'--label','factory.verifier=p3-independent-F','--label','factory.audit=true',...args],{encoding:'utf8',timeout:60000,maxBuffer:262144});}
 finally{
  const cleanup=invoke('docker',['rm','-f',name],{encoding:'utf8',timeout:15000,maxBuffer:65536});
  if(cleanup.error||cleanup.signal||cleanup.status!==0&&!/No such (?:container|object)/i.test(cleanup.stderr??''))throw Error('independent F container cleanup failed for '+name,{cause:cleanup.error});
 }
}
export function parseStrictTap(stdout,count){
 const read=name=>{const rows=[...stdout.matchAll(new RegExp('^# '+name+' ([0-9]+)\\r?$','gm'))];return rows.length===1?Number(rows[0][1]):null;};
 const counts=Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(k=>[k,read(k)]));
 const plan=[...stdout.matchAll(/^1\.\.([0-9]+)\r?$/gm)];
 const cases=[...stdout.matchAll(/^ok ([0-9]+) - .+$/gm)].map(x=>Number(x[1]));
 const passed=counts.tests===count&&counts.pass===count&&counts.fail===0&&counts.cancelled===0&&counts.skipped===0&&counts.todo===0&&plan.length===1&&Number(plan[0][1])===count&&cases.length===count&&cases.every((n,i)=>n===i+1)&&!/^not ok /m.test(stdout)&&!/^(?:not )?ok .+ # (?:SKIP|TODO)\b/im.test(stdout);
 return {...counts,passed};
}
export function validateP3Evidence(e,expectedBase=ORIGINAL_BASE){
 assert.ok(oid(expectedBase),'trusted base required');assert.equal(e.baseCommit,expectedBase,'base mismatch');
 assert.match(e.imageDigest,/^sha256:[a-f0-9]{64}$/);assert.equal(e.model,'qwen2.5-coder:1.5b');assert.match(e.digest,/^[a-f0-9]{64}$/);
 assert.equal(e.staleRejected,true);assert.equal(e.tasks?.length,2);assert.deepEqual(e.tasks.map(t=>t.id).sort(),['clamp','sum']);
 const ids=new Set();
 return e.tasks.map(t=>{
  assert.equal(t.state,'review');const a=JSON.parse(t.artifact),p=PLANS[t.id];
  assert.equal(a.version,2);assert.equal(a.kind,'repository-patch');assert.equal(a.taskId,t.id);
  assert.equal(a.repository,'overurdream-collab/AI-Software-Factory');assert.equal(a.baseCommit,expectedBase);
  assert.ok(typeof a.attemptId==='string'&&a.attemptId&&!ids.has(a.attemptId),'distinct attempt identity required');ids.add(a.attemptId);
  assert.ok(oid(a.candidateTree));assert.deepEqual(a.changedPaths,[p.source]);
  assert.ok(typeof a.patch==='string'&&a.patch.length&&Buffer.byteLength(a.patch)<=16384);assert.equal(sha(a.patch),a.patchSha256);
  const attempts=e.attempts?.filter(x=>x.taskId===t.id&&x.attemptId===a.attemptId&&x.state==='submitted');assert.equal(attempts?.length,1);
  assert.equal(attempts[0].artifactSha256,sha(t.artifact),'attempt journal must bind exact serialized artifact');
  assert.ok(attempts[0].owner&&attempts[0].owner!=='p3-independent-F'&&!/^independent-F/.test(attempts[0].owner),'verifier cannot implement its candidate');
  return a;
 });
}
// The runner factory is an operator-only programmatic injection point for labelled
// component/fault tests. CLI always fixes E's real Docker runner and F's commands.
export async function runDurableAuditPhase({store,output,workspace,binding,commands,imageDigest,
 auditRunnerFactory=createProjectRunner,leaseTtlMs=15000}){
 assert.ok(Number.isSafeInteger(leaseTtlMs)&&leaseTtlMs>=1000&&leaseTtlMs<=60000);
 const bindingSha256=sha(JSON.stringify(binding)),id='f-audit-'+bindingSha256.slice(0,40),owner='p3-independent-F';
 const prior=await store.transact(s=>{
  enqueue(s,[{id,role:id,goal:JSON.stringify(binding),deps:[]}]);
  return structuredClone(s.tasks.find(t=>t.id===id));
 });
 if(prior.state==='review'){
  const retained=JSON.parse(prior.artifact);assert.equal(retained.bindingSha256,bindingSha256);
  for(const channel of ['stdout','stderr']){
   const log=retained.logs[channel];assert.equal(log.file,log.file.split('/').at(-1));
   assert.equal(sha(readFileSync(join(output,log.file))),log.sha256,'cached audit log mismatch');
  }
  assert.deepEqual(parseStrictTap(readFileSync(join(output,retained.logs.stdout.file),'utf8'),binding.tests),retained.tests,'cached audit TAP mismatch');
  return {...retained,audit:{taskId:id,attemptId:prior.attemptId,reused:true}};
 }
 // Reconcile expired resources before replacing their audit lease. Ownership and
 // immutable-container-ID checks remain E/D's responsibility, not a name sweep.
 await createReconciler({store})();
 const task=await store.transact(s=>claim(s,id,owner,Date.now(),leaseTtlMs,3));
 assert.ok(task,'audit already running or retry budget exhausted');
 try{
  const result=await withHeartbeat({store,task,owner,clock:Date.now,ttl:leaseTtlMs,deadlineMs:120000,
   operation:(_task,signal)=>auditRunnerFactory({store,taskId:task.id,attemptId:task.attemptId,leaseToken:task.token,owner,clock:Date.now,imageDigest,
    auditPhase:binding.phase,sourceTaskId:binding.taskId})({workspace,commands,signal,
     limits:{timeoutMs:60000,memoryMb:256,cpus:1,pids:64,maxOutputBytes:262144}})});
  assert.equal(result.runtime,'docker');assert.equal(result.imageDigest,imageDigest);assert.equal(result.commands?.length,1);
  const r=result.commands[0];assert.deepEqual(r.argv,commands[0].argv);assert.equal(r.cwd,commands[0].cwd);assert.ok(Number.isInteger(r.exitCode));
  assert.equal(typeof r.stdout,'string');assert.equal(typeof r.stderr,'string');
  const logs={};for(const channel of ['stdout','stderr']){const file=binding.taskId+'-'+binding.phase+'-'+task.attemptId+'.'+channel+'.log';writeFileSync(join(output,file),r[channel],{flag:'wx',mode:0o600});logs[channel]={file,sha256:sha(r[channel])};}
  const phase={bindingSha256,exitCode:r.exitCode,tests:parseStrictTap(r.stdout,binding.tests),logs,runtime:result.runtime,imageDigest,
   audit:{taskId:task.id,attemptId:task.attemptId,reused:false}};
  await store.transact(s=>submit(s,task.id,task.token,JSON.stringify(phase),Date.now()));
  return phase;
 }catch(error){await store.transact(s=>failExecution(s,task.id,task.token,Date.now()));throw error;}
}
async function verifyP3EvidenceInSession({evidenceFile,repositoryPath=resolve('.'),outputRoot,expectedBase=ORIGINAL_BASE,testedCommits={},
 auditRunnerFactory=createProjectRunner,leaseTtlMs=15000,auditStore,workRoot}){
 const raw=readFileSync(evidenceFile),e=JSON.parse(raw),artifacts=validateP3Evidence(e,expectedBase);
 const repo=resolve(repositoryPath),output=resolve(outputRoot);
 assert.ok(output!==repo&&!output.startsWith(repo+sep),'evidence must be outside repository');mkdirSync(output,{recursive:true,mode:0o700});
 const results=[];
 for(const a of artifacts){
  const startedAt=Date.now();
  const plan=PLANS[a.taskId],root=mkdtempSync(join(workRoot,'p3-F-')),checkout=join(root,'checkout'),stage=join(root,'stage');
  chmodSync(root,0o755);mkdirSync(stage,{mode:0o755});chmodSync(stage,0o755);
  const checks=readFileSync(new URL('../fixtures/p3-acceptance/'+a.taskId+'-checks.mjs',import.meta.url));
  const planSha256=sha(Buffer.concat([checks,...['evaluate.mjs','evaluate-worker.mjs'].map(file=>readFileSync(new URL('../fixtures/p3-acceptance/'+file,import.meta.url)))]));
  try{
   git(root,['clone','--no-local','--no-checkout','--',repo,checkout]);git(checkout,['checkout','--detach',expectedBase]);
   assert.equal(git(checkout,['status','--porcelain']),'');
   const before=git(checkout,['ls-tree',expectedBase,'--',plan.source]).trim();assert.match(before,/^100644 blob [a-f0-9]{40}\t/);
   const run=async phase=>{
    const source=git(checkout,['show',':'+plan.source]);assert.ok(Buffer.byteLength(source)<=16384);
    writeFileSync(join(stage,'candidate.mjs'),source,{mode:0o644});writeFileSync(join(stage,'checks.test.mjs'),checks,{mode:0o644});chmodSync(join(stage,'candidate.mjs'),0o644);chmodSync(join(stage,'checks.test.mjs'),0o644);
    for(const file of ['evaluate.mjs','evaluate-worker.mjs']){writeFileSync(join(stage,file),readFileSync(new URL('../fixtures/p3-acceptance/'+file,import.meta.url)),{mode:0o644});chmodSync(join(stage,file),0o644);}
    const commands=[{argv:['node','--test','--test-reporter=tap','checks.test.mjs'],cwd:'.'}];
    return runDurableAuditPhase({store:auditStore,output,workspace:stage,imageDigest:e.imageDigest,auditRunnerFactory,leaseTtlMs,commands,
     binding:{version:1,sourceEvidenceSha256:sha(raw),taskId:a.taskId,originalAttemptId:a.attemptId,baseCommit:expectedBase,patchSha256:a.patchSha256,
      candidateTree:a.candidateTree,testedCommit:testedCommits[a.taskId]??null,imageDigest:e.imageDigest,planSha256,phase,tests:plan.tests}});
   };
   const baseline=await run('baseline');assert.equal(baseline.exitCode,1,'baseline must fail');assert.ok(!baseline.tests.passed);assert.equal(baseline.tests.tests,plan.tests,'baseline must run the full trusted suite');assert.ok(baseline.tests.fail>0);assert.equal(baseline.tests.pass+baseline.tests.fail,plan.tests);for(const k of ['cancelled','skipped','todo'])assert.equal(baseline.tests[k],0);
   if(testedCommits[a.taskId]){
    const head=testedCommits[a.taskId];assert.ok(oid(head));git(checkout,['checkout','--detach',head]);
    assert.deepEqual(git(checkout,['rev-list','--parents','-n','1',head]).trim().split(' '),[head,expectedBase],'tested head must have exact base parent');
   }else{const patch=join(root,'candidate.diff');writeFileSync(patch,a.patch);git(checkout,['apply','--index','--binary','--',patch]);}
   assert.equal(git(checkout,['write-tree']).trim(),a.candidateTree,'candidate tree mismatch');
   assert.deepEqual(git(checkout,['diff','--name-only','-z',expectedBase,'--']).split('\0').filter(Boolean),[plan.source]);
   assert.equal(sha(git(checkout,['diff','--binary','--no-ext-diff','--no-textconv',expectedBase,'--'])),a.patchSha256);
   assert.match(git(checkout,['ls-files','--stage','--',plan.source]),/^100644 /,'candidate must remain regular source');
   const candidate=await run('candidate'),passed=candidate.exitCode===0&&candidate.tests.passed;
   const evidence={version:1,kind:'acceptance',verifierId:'p3-independent-F',startedAt,finishedAt:Math.max(startedAt,Date.now()),taskId:a.taskId,attemptId:a.attemptId,baseCommit:expectedBase,repository:a.repository,patchSha256:a.patchSha256,candidateTree:a.candidateTree,model:e.model,modelDigest:e.digest,imageDigest:e.imageDigest,planSha256,...(testedCommits[a.taskId]?{testedCommit:testedCommits[a.taskId]}:{}),commands:[{argv:['node','--test','--test-reporter=tap','checks.test.mjs'],cwd:'.',exitCode:candidate.exitCode,status:passed?'passed':'failed'}],tests:{total:candidate.tests.tests,passed:candidate.tests.pass,failed:candidate.tests.fail,skipped:candidate.tests.skipped,todo:candidate.tests.todo},logs:Object.values(candidate.logs).map(x=>({ref:join(output,x.file),sha256:x.sha256})),runtime:'docker',audit:{database:'audit.sqlite',baseline:baseline.audit,candidate:candidate.audit},baseline,candidate,passed};
   writeFileSync(join(output,a.taskId+'-acceptance.json'),JSON.stringify(evidence,null,2)+'\n',{mode:0o600});results.push(evidence);
   assert.equal(passed,true,'independent acceptance rejected '+a.taskId);
  }finally{rmSync(root,{recursive:true,force:true});}
 }
 const report={version:1,kind:'independent-p3-artifact-acceptance',sourceEvidenceSha256:sha(raw),expectedBase,passed:results.length===2&&results.every(x=>x.passed),results,scope:'Exact retained artifacts only; does not certify simultaneous inference, generation-phase crash, delivery-phase recovery or 24-hour service.'};
 await auditStore.transact(s=>{s.verifierReports??=[];s.verifierReports.push({sourceEvidenceSha256:sha(raw),reportSha256:sha(JSON.stringify(report)),passed:report.passed,finishedAt:Date.now()});});
 writeFileSync(join(output,'acceptance.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});return report;
}
export async function verifyP3Evidence(options){
 const {evidenceFile,outputRoot,expectedBase=ORIGINAL_BASE,leaseTtlMs=15000}=options;
 const raw=readFileSync(evidenceFile);validateP3Evidence(JSON.parse(raw),expectedBase);
 const output=resolve(outputRoot),repo=resolve(options.repositoryPath??'.');
 assert.ok(output!==repo&&!output.startsWith(repo+sep),'evidence must be outside repository');
 mkdirSync(output,{recursive:true,mode:0o700});
 const workspaceRoot=join(output,'audit-work');mkdirSync(workspaceRoot,{recursive:true,mode:0o700});
 const store=new SQLiteStore(join(output,'audit.sqlite'));
 const id='f-session-'+randomUUID(),owner='p3-independent-F';let session,managed,cleaned=false;
 try{
  // A restarted verifier reaps only expired, durably owned resources before
  // allocating its replacement workspace. No mount-name sweep is performed.
  await createReconciler({store})();
  const reconciled=await reconcileWorkspaces({store,allowedRoots:[workspaceRoot]});
  assert.ok(!reconciled.some(r=>r.status==='blocked'),'prior verifier workspace requires reconciliation');
  session=await store.transact(s=>{
   enqueue(s,[{id,role:id,goal:JSON.stringify({kind:'verifier-session',sourceEvidenceSha256:sha(raw),expectedBase}),deps:[]}]);
   return claim(s,id,owner,Date.now(),leaseTtlMs,3);
  });
  assert.ok(session,'verifier session lease required');
  return await withHeartbeat({store,task:session,owner,clock:Date.now,ttl:leaseTtlMs,deadlineMs:300000,
   operation:async()=>{
    managed=await createRegisteredWorkspace({root:workspaceRoot,kind:'stage',workspaceContext:{store,taskId:id,attemptId:session.attemptId,leaseToken:session.token,owner,clock:Date.now}});
    await store.transact(s=>{s.verifierSessions??=[];s.verifierSessions.push({taskId:id,attemptId:session.attemptId,workspaceId:managed.workspaceId,sourceEvidenceSha256:sha(raw),startedAt:Date.now()});});
    const report=await verifyP3EvidenceInSession({...options,expectedBase,leaseTtlMs,auditStore:store,workRoot:managed.workspace});
    // Reports and exact raw logs are already committed outside this workspace.
    // Only then remove its private checkout/stage, while its owner is live.
    await managed.cleanup({reason:'verifier-report-retained'});cleaned=true;
    await store.transact(s=>submit(s,id,session.token,JSON.stringify({kind:'verifier-session-report',sourceEvidenceSha256:sha(raw),reportSha256:sha(JSON.stringify(report)),passed:report.passed}),Date.now()));
    return report;
   }});
 }catch(error){
  if(session)await store.transact(s=>failExecution(s,id,session.token,Date.now()));
  throw error;
 }finally{
  try{
   if(managed&&!cleaned){
    await createReconciler({store})();
    const reconciled=await reconcileWorkspaces({store,allowedRoots:[workspaceRoot]});
    assert.ok(!reconciled.some(r=>r.status==='blocked'),'verifier workspace cleanup failed');
   }
  }finally{store.close();}
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){assert.ok(process.argv[2]&&process.argv[3],'usage: node scripts/p3-independent-acceptance.mjs evidence.json OUTPUT_DIR [TRUSTED_BASE]');console.log(JSON.stringify(await verifyP3Evidence({evidenceFile:process.argv[2],outputRoot:process.argv[3],expectedBase:process.argv[4]??ORIGINAL_BASE,testedCommits:process.env.P3_TESTED_COMMITS_FILE?JSON.parse(readFileSync(process.env.P3_TESTED_COMMITS_FILE,'utf8')):{}}),null,2));}
