import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {verifyP3Evidence,validateP3Evidence} from './p3-independent-acceptance.mjs';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {enqueue} from '../src/intake.mjs';
import {claim,submit,failExecution} from '../src/leases.mjs';
import {renew} from '../src/heartbeat.mjs';
import {recordResource,markResourceCleaned} from '../src/attempt-store.mjs';
import {createProjectRunner} from '../src/sandbox.mjs';
import {createReconciler} from '../src/reconciler.mjs';
import {reconcileWorkspaces} from '../src/workspace-registry.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:10000,maxBuffer:262144,stdio:['ignore','pipe','pipe']}).trim();
const limits={waitMs:90000,leaseTtlMs:6000};
export async function runVerifierCrash({evidenceFile,outputRoot,repositoryPath=resolve('.'),expectedBase}){
 const raw=await readFile(evidenceFile),e=JSON.parse(raw);validateP3Evidence(e,expectedBase);
 const output=resolve(outputRoot),auditOutput=join(output,'f-recovery'),db=join(auditOutput,'audit.sqlite');
 await mkdir(auditOutput,{recursive:true,mode:0o700});
 const storeAt=()=>new SQLiteStore(db);
 let store=storeAt(),child,exited,live,foreign,orphan,interrupted,orphanStage,report;
 const nonce=randomUUID(),controlId='g5-live-'+randomUUID();
 const summary=async()=>store.transact(s=>({tasks:s.tasks.map(({id,state,attemptId,attempts,worker})=>({id,state,attemptId,attempts,worker})),attempts:(s.attempts??[]).map(({token,...a})=>a),resources:(s.resources??[]).map(({leaseToken,...r})=>r),workspaceRegistry:(s.workspaceRegistry??[]).map(({leaseToken,...r})=>r),verifierReports:s.verifierReports??[]}));
 const waitFor=async fn=>{const end=Date.now()+limits.waitMs;while(Date.now()<end){const value=await fn();if(value)return value;if(child?.exitCode!==null&&child?.exitCode!==undefined)throw Error('verifier exited before running command');await delay(100);}throw Error('verifier fault boundary timed out');};
 try{
  // An independently live registered container and an unrelated unregistered
  // container are positive controls for narrowly owned reconciliation.
  await store.transact(s=>enqueue(s,[{id:controlId,role:controlId,goal:'trusted live preservation control',deps:[]}]));
  live=await store.transact(s=>claim(s,controlId,'g5-live-control',Date.now(),300000,2));
  const resourceId=randomUUID();live.resourceId=resourceId;live.name='factory-project-'+resourceId;
  await store.transact(s=>recordResource(s,{id:resourceId,name:live.name,kind:'docker',taskId:live.id,attemptId:live.attemptId,leaseToken:live.token,owner:live.worker,createdAt:Date.now()}));
  docker('run','-d','--pull=never','--name',live.name,'--network=none','--label','factory.runtime=project-v1','--label','factory.task='+live.id,'--label','factory.attempt='+live.attemptId,'node@'+e.imageDigest,'node','-e','setInterval(()=>{},1000)');
  foreign='factory-project-'+randomUUID();
  docker('run','-d','--pull=never','--name',foreign,'--network=none','node@'+e.imageDigest,'node','-e','setInterval(()=>{},1000)');
  const spawnVerifier=fault=>{
   const p=spawn(process.execPath,[fileURLToPath(import.meta.url),fault?'fault-child':'normal-child',resolve(evidenceFile),auditOutput,expectedBase,nonce],{cwd:repositoryPath,stdio:['ignore','ignore','inherit']});
   const done=new Promise((res,rej)=>{p.once('error',rej);p.once('exit',(code,signal)=>res({pid:p.pid,code,signal}));});return {p,done};
  };
  ({p:child,done:exited}=spawnVerifier(true));
  interrupted=await waitFor(async()=>{
   const state=await store.transact(s=>({tasks:structuredClone(s.tasks),resources:structuredClone(s.resources??[])}));
   for(const task of state.tasks){
    if(task.state!=='running'||!task.id.startsWith('f-audit-'))continue;
    const binding=JSON.parse(task.goal);if(binding.phase!=='candidate')continue;
    const resource=state.resources.find(r=>r.taskId===task.id&&r.attemptId===task.attemptId&&r.cleanedAt===undefined);if(!resource)continue;
    try{
     const [container]=JSON.parse(docker('container','inspect',resource.name));
     if(!container.State.Running||docker('exec',resource.name,'cat','/work/g5-verifier-command-started')!==nonce)continue;
     return {task,resource,containerId:container.Id,stage:container.Mounts.find(m=>m.Destination==='/workspace')?.Source,binding};
    }catch{}
   }
   return null;
  });
  orphan=interrupted.resource.name;orphanStage=interrupted.stage;
  assert.equal(child.exitCode,null);assert.ok(child.kill('SIGKILL'));
  const killed=await exited;assert.equal(killed.signal,'SIGKILL');
  assert.equal(docker('inspect','--format','{{.State.Running}}',orphan),'true','orphan must survive verifier SIGKILL');
  store.close();store=storeAt();
  const lease=await store.transact(s=>structuredClone(s.tasks.find(t=>t.id===interrupted.task.id)));
  const workspaceLease=await store.transact(s=>{
   const r=s.workspaceRegistry?.find(r=>orphanStage.startsWith(r.path+sep)&&r.status!=='cleaned');
   assert.ok(r,'actual verifier mount must belong to a durable workspace');
   const task=s.tasks.find(t=>t.id===r.taskId&&t.attemptId===r.attemptId);assert.ok(task);
   return {workspaceId:r.id,taskId:task.id,attemptId:task.attemptId,expiresAt:task.expiresAt};
  });
  assert.ok(lease.expiresAt>Date.now(),'pre-expiry observation required');
  assert.deepEqual(await createReconciler({store})(),[],'live lease must protect the orphan');
  assert.equal(docker('inspect','--format','{{.State.Running}}',orphan),'true');
  await delay(Math.max(0,Math.max(lease.expiresAt,workspaceLease.expiresAt)-Date.now()+50));
  await assert.rejects(store.transact(s=>renew(s,{id:lease.id,token:lease.token,owner:lease.worker,now:Date.now(),ttl:limits.leaseTtlMs})),/stale heartbeat/);
  await assert.rejects(store.transact(s=>submit(s,lease.id,lease.token,'stale result',Date.now())),/invalid or expired lease/);
  const cleaned=await createReconciler({store})();assert.deepEqual(cleaned,[interrupted.resource.id]);
  assert.throws(()=>docker('container','inspect',orphan));
  for(const name of [live.name,foreign])assert.equal(docker('inspect','--format','{{.State.Running}}',name),'true','unrelated/live controls must survive');
  // Workspace reconciliation also uses the dead verifier's durable lease and
  // root/inode/marker guards; no manually discovered mount is deleted.
  assert.ok(typeof orphanStage==='string'&&orphanStage.startsWith(join(auditOutput,'audit-work')+sep));
  const workspaceCleaned=await reconcileWorkspaces({store,allowedRoots:[join(auditOutput,'audit-work')]});
  assert.deepEqual(workspaceCleaned.map(r=>({id:r.id,status:r.status})),[{id:workspaceLease.workspaceId,status:'cleaned'}]);
  store.close();store=undefined;
  const recovered=spawnVerifier(false);child=recovered.p;exited=recovered.done;
  const result=await exited;assert.equal(result.code,0);assert.equal(result.signal,null);
  store=storeAt();
  const accepted=JSON.parse(await readFile(join(auditOutput,'acceptance.json'),'utf8'));
  assert.equal(accepted.passed,true);assert.equal(accepted.sourceEvidenceSha256,hash(raw));assert.equal(accepted.expectedBase,expectedBase);
  for(const f of accepted.results){
   const original=JSON.parse(e.tasks.find(t=>t.id===f.taskId).artifact);
   for(const key of ['taskId','attemptId','repository','baseCommit','patchSha256','candidateTree'])assert.equal(f[key],original[key]);
   assert.deepEqual(f.tests,{total:10,passed:10,failed:0,skipped:0,todo:0});
   for(const phase of ['baseline','candidate'])for(const channel of ['stdout','stderr']){
    const log=f[phase].logs[channel];assert.equal(hash(await readFile(join(auditOutput,log.file))),log.sha256);
   }
  }
  const state=await summary(),oldAttempt=state.attempts.find(a=>a.attemptId===lease.attemptId);
  assert.equal(oldAttempt.state,'expired');
  const replacement=state.tasks.find(t=>t.id===lease.id);assert.notEqual(replacement.attemptId,lease.attemptId);assert.equal(replacement.state,'review');
  const auditResources=state.resources.filter(r=>r.taskId.startsWith('f-audit-'));assert.ok(auditResources.length>=5);assert.ok(auditResources.every(r=>r.cleanedAt!==undefined));
  assert.ok(state.workspaceRegistry.length>=2);assert.ok(state.workspaceRegistry.every(r=>r.status==='cleaned'));
  assert.ok(state.verifierReports.some(r=>r.passed&&r.sourceEvidenceSha256===hash(raw)));
  assert.equal(hash(await readFile(evidenceFile)),hash(raw),'retained input cannot change or regenerate');
  report={version:1,kind:'g5-real-verifier-sigkill-recovery',passed:true,expectedBase,sourceEvidenceSha256:hash(raw),imageDigest:e.imageDigest,
   interruption:{pid:killed.pid,signal:killed.signal,auditTaskId:lease.id,auditAttemptId:lease.attemptId,phase:interrupted.binding.phase,
    originalTaskId:interrupted.binding.taskId,containerId:interrupted.containerId,resourceId:interrupted.resource.id,commandMarkerObserved:true,
    protectedBeforeExpiry:true,staleHeartbeatRejected:true,staleResultRejected:true,removedAfterRealExpiry:true,
    workspaceId:workspaceLease.workspaceId,workspaceRemovedThroughDurableRegistry:true,candidateEvaluationObserved:true},
   preservationControls:{livePreserved:true,foreignPreserved:true},replacement:{auditTaskId:replacement.id,auditAttemptId:replacement.attemptId,state:replacement.state},
   auditResources,state,acceptance:accepted,modelRegenerated:false,continuous24HoursVerified:false,
   scope:'Actual F verifier process interrupted after a genuine candidate evaluation returned inside its fixed F checks in E Docker, while a trusted preload held the assertion boundary; production checks unchanged; exact retained artifacts reverified without model regeneration.'};
  await writeFile(join(output,'g5-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});
  return report;
 }finally{
  if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}
  store??=storeAt();
  for(const name of [orphan,live?.name,foreign])if(name)try{docker('rm','-f',name);}catch{}
  if(live)await store.transact(s=>{markResourceCleaned(s,live.resourceId,Date.now());failExecution(s,live.id,live.token,Date.now());});
  store.close();
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,file,output,base,nonce]=process.argv.slice(2);
 if(mode==='fault-child'||mode==='normal-child'){
  const options={evidenceFile:file,outputRoot:output,expectedBase:base};
  if(mode==='fault-child'){
   options.leaseTtlMs=limits.leaseTtlMs;
   options.auditRunnerFactory=context=>{
    const actual=createProjectRunner(context);
    return async request=>{
     if(context.auditPhase!=='candidate')return actual(request);
     // Trusted fault injection runs the real candidate child and only then
     // pauses the F parent's assertion boundary. Candidate bytes/tests stay fixed.
     const hook="const cp=require('node:child_process'),fs=require('node:fs'),original=cp.spawnSync;cp.spawnSync=function(...args){const result=original(...args);if(args[1]?.[0]==='--input-type=module'&&args[1]?.[1]==='-e'&&result.status===0){fs.writeFileSync('g5-verifier-command-started',"+JSON.stringify(nonce)+");Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);}return result;};require('node:module').syncBuiltinESMExports();";
     await writeFile(join(request.workspace,'g5-fault-preload.cjs'),hook,{mode:0o644});
     const commands=request.commands.map(c=>({...c,argv:['node','--require','./g5-fault-preload.cjs',...c.argv.slice(1)]}));
     return actual({...request,commands});
    };
   };
  }
  await verifyP3Evidence(options);
 }else{
  assert.ok(mode&&file&&output,'usage: node scripts/g5-verifier-crash.mjs EVIDENCE OUTPUT TRUSTED_BASE');
  const report=await runVerifierCrash({evidenceFile:mode,outputRoot:file,expectedBase:output});
  console.log(JSON.stringify({kind:report.kind,passed:report.passed,interruption:report.interruption,modelRegenerated:false}));
 }
}
