import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {claim,submit} from '../src/leases.mjs';
import {reserveReview,finishReview} from '../src/review-lease.mjs';
import {createRegisteredWorkspace} from '../src/workspace-registry.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
function controlArtifact(task,patch){
 return JSON.stringify({taskId:task.id,attemptId:task.attemptId,patch,patchSha256:hash(patch)});
}

test('rejected prior artifact remains durable while a replacement attempt cleans its own disposable stage',async()=>{
 const root=await mkdtemp(join(tmpdir(),'g5-workspace-review-retry-')),work=join(root,'work');
 await mkdir(work);const store=new SQLiteStore(join(root,'state.sqlite'));let now=100;
 try{
  await store.transact(s=>s.tasks.push({id:'review-retry',role:'dev',state:'queued',attempts:0,deps:[]}));
  const prior=await store.transact(s=>claim(s,'dev','prior-worker',now++,1000,2));
  const rejected=controlArtifact(prior,'known rejected control patch');
  await store.transact(s=>submit(s,prior.id,prior.token,rejected,now++));
  const review=await store.transact(s=>reserveReview(s,'dev','independent-F',now++,1000));
  assert.equal(await store.transact(s=>finishReview(s,prior.id,review.reviewToken,now++,false,'known rejection evidence',2)),'queued');
  const current=await store.transact(s=>claim(s,'dev','replacement-worker',now++,1000,2));
  assert.notEqual(current.attemptId,prior.attemptId);
  assert.equal(current.artifact,rejected,'a retry may retain the previous rejected artifact');
  const workspace=await createRegisteredWorkspace({root:work,kind:'stage',workspaceContext:{store,taskId:current.id,attemptId:current.attemptId,leaseToken:current.token,owner:current.worker,clock:()=>now}});
  assert.equal((await workspace.cleanup({reason:'completed-baseline-stage'})).status,'cleaned');
  await assert.rejects(access(workspace.workspace));
  const saved=await store.transact(s=>structuredClone(s));
  const record=saved.workspaceRegistry.find(r=>r.id===workspace.workspaceId);
  assert.equal(record.status,'cleaned');assert.equal(record.attemptId,current.attemptId);
  assert.deepEqual(record.cleanupEvidence,{kind:'disposable-stage',reason:'completed-baseline-stage'});
  assert.equal(saved.tasks[0].artifact,rejected,'cleanup must not overwrite the previous candidate');
  assert.ok(saved.attempts.some(a=>a.attemptId===prior.attemptId&&a.phase==='execution'&&a.state==='submitted'&&a.artifactSha256===hash(rejected)));
  assert.ok(saved.attempts.some(a=>a.attemptId===prior.attemptId&&a.phase==='review'&&a.state==='failed'&&a.evidence==='known rejection evidence'));
 }finally{store.close();await rm(root,{recursive:true,force:true});}
});

test('an explicitly supplied artifact for another attempt still blocks stage deletion',async()=>{
 const root=await mkdtemp(join(tmpdir(),'g5-workspace-explicit-artifact-')),work=join(root,'work');
 await mkdir(work);const store=new SQLiteStore(join(root,'state.sqlite'));const now=100;
 try{
  await store.transact(s=>s.tasks.push({id:'current',role:'dev',state:'queued',attempts:0,deps:[]}));
  const current=await store.transact(s=>claim(s,'dev','worker',now,1000,2));
  const workspace=await createRegisteredWorkspace({root:work,kind:'stage',workspaceContext:{store,taskId:current.id,attemptId:current.attemptId,leaseToken:current.token,owner:current.worker,clock:()=>now}});
  const wrong=controlArtifact({...current,attemptId:'different-attempt'},'known wrong-identity patch');
  await assert.rejects(workspace.cleanup({artifact:wrong}),/workspace artifact mismatch/);
  const quarantined=await store.transact(s=>structuredClone(s.workspaceRegistry[0]));
  assert.equal(quarantined.status,'quarantined');assert.equal(quarantined.cleanedAt,undefined);assert.equal(quarantined.cleanupEvidence,undefined);
  assert.equal((await workspace.cleanup()).status,'cleaned','the live owner can reconcile without the invalid artifact');
 }finally{store.close();await rm(root,{recursive:true,force:true});}
});
