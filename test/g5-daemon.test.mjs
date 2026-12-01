import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {enqueueSpec} from '../src/attempt-store.mjs';
import {deliverDurable} from '../src/github-delivery.mjs';
import {runDaemon} from '../src/daemon.mjs';

test('daemon persists independent review and delivery progress through the real stage adapters with synthetic execution/remote',async()=>{
 const root=await mkdtemp(join(tmpdir(),'g5-daemon-'));
 const store=new SQLiteStore(join(root,'state.sqlite')),controller=new AbortController();
 const base='a'.repeat(40),tree='b'.repeat(40),sha='c'.repeat(40),repository='owner/repo';
 const spec={version:1,id:'bounded',role:'dev',goal:'synthetic daemon pipeline control',deps:[],repository,baseCommit:base,allowedPaths:['index.js'],testPlanId:'known-control',limits:{maxAttempts:2,maxReviewAttempts:2,deadlineMs:1000,maxPatchBytes:100}};
 let head=null,prs=[],pushes=0,creates=0,reconciles=0;const reports=[];
 const remote={
  ref:async(_r,b)=>b==='integration'?base:head,
  commit:async()=>({tree,parent:base}),
  push:async(_q,c)=>{head=c.sha;pushes++;},
  findPRs:async()=>prs,
  createPR:async q=>{creates++;prs=[{state:'open',head,base,headBranch:q.branch,baseBranch:'integration',repository,number:1,url:'https://example.invalid/1'}];},
  checks:async()=>[{name:'independent',sha,id:123,conclusion:'success'}]
 };
 try{
  await store.transact(s=>enqueueSpec(s,spec));
  const result=await runDaemon({store,signal:controller.signal,idleMs:1,maxBackoffMs:2,maxTasks:1,
   workers:[{role:'dev',worker:'B-control',reviewer:'F-control',ttl:1000,maxAttempts:2,
    execute:async t=>{const patch='known control bytes';return JSON.stringify({version:2,kind:'repository-patch',taskId:t.id,attemptId:t.attemptId,repository,baseCommit:base,patch,patchSha256:createHash('sha256').update(patch).digest('hex'),candidateTree:tree,changedPaths:['index.js']});},
    verify:async t=>({passed:true,evidence:JSON.stringify({...JSON.parse(t.artifact),version:1,kind:'acceptance',verifierId:'F-control',passed:true,commands:[{exitCode:0,status:'passed'}],tests:{passed:1,failed:0,skipped:0}})})}],
   reconcile:async()=>{reconciles++;},
   deliver:async()=>[await deliverDurable({store,taskId:spec.id,owner:'C-control',allowlist:[repository],approvedVerifierIds:['F-control'],remote,prepare:async()=>({sha,tree,parent:base}),baseBranch:'integration',requiredChecks:['independent']})],
   onProgress:row=>{reports.push(row);controller.abort();}
  });
  assert.equal(result.rounds,1);assert.equal(reconciles,1);assert.equal(pushes,1);assert.equal(creates,1);
  assert.deepEqual(reports[0].states,['accepted']);assert.deepEqual(reports[0].deliveryStates,['delivered']);
  assert.equal(reports[0].progress.passedReviews,1);assert.equal(reports[0].progress.delivered,1);
  assert.equal(reports[0].progress.executionAttempts,1);
  assert.equal((await store.transact(s=>s.deliveries[0])).checkedCommit,sha);
 }finally{store.close();await rm(root,{recursive:true,force:true});}
});

test('daemon real elapsed deadline interrupts idle backoff and reports its reason',async()=>{
 const controller=new AbortController();
 const result=await runDaemon({store:{transact:async f=>f({tasks:[]})},workers:[],signal:controller.signal,
  idleMs:10000,maxBackoffMs:10000,deadlineMs:40,reconcile:async()=>{}});
 assert.equal(result.reason,'deadline');assert.ok(result.elapsedMs>=30&&result.elapsedMs<2000);
});

test('operator stop and task budget prevent workers and delivery from starting',async()=>{
 for(const mode of ['stop','budget']){
  let operations=0;const controller=new AbortController();
  const result=await runDaemon({store:{transact:async f=>f({tasks:[{},{}]})},workers:[],signal:controller.signal,
   maxTasks:1,stopRequested:async()=>mode==='stop',reconcile:async()=>{operations++;},deliver:async()=>{operations++;return[];}});
  assert.equal(result.reason,mode==='stop'?'operator-stop':'task-budget');assert.equal(operations,0);assert.equal(result.rounds,0);
 }
});

test('delivery errors are visible as errors and back off without manufacturing delivered progress',async()=>{
 const controller=new AbortController();let report;
 await runDaemon({store:{transact:async f=>f({tasks:[]})},workers:[],signal:controller.signal,idleMs:1,maxBackoffMs:4,
  reconcile:async()=>{},deliver:async()=>{throw Error('synthetic unavailable credential');},onProgress:row=>{report=row;controller.abort();}});
 assert.deepEqual(report.states,['error']);assert.equal(report.progress.delivered,0);assert.equal(report.delay,2);
});
