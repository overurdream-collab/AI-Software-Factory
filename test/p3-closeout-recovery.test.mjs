import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {claim,submit} from '../src/leases.mjs';
import {reserveReview,finishReview} from '../src/review-lease.mjs';
import {enqueueSpec,getDelivery,finishDelivery} from '../src/attempt-store.mjs';
import {deliverDurable,deliveryKey} from '../src/github-delivery.mjs';

// This remote is deliberately synthetic. Persisting its side effects separately
// lets a genuine process kill test the uncertain-outcome recovery boundary.
function syntheticRemote(path,readFileSync,writeFileSync){
 const read=()=>JSON.parse(readFileSync(path,'utf8'));
 const save=s=>writeFileSync(path,JSON.stringify(s),{flush:true});
 return {
  async ref(repository,branch){const s=read();return branch==='main'?s.base:s.head;},
  async commit(){const s=read();return {tree:s.tree,parent:s.base};},
  async push(request,candidate){const s=read();s.pushes++;s.head=candidate.sha;save(s);},
  async findPRs(){return read().prs;},
  async createPR(request){const s=read();s.creates++;s.prs.push({state:'open',head:s.sha,base:s.base,headBranch:request.branch,baseBranch:'main',repository:request.repository,number:1,url:'https://example.invalid/synthetic/1'});save(s);},
  async checks(){const s=read();return [{name:'test',sha:s.sha,id:1,conclusion:'success'}];}
 };
}

test('SQLite delivery recovers after real SIGKILL after synthetic PR creation without duplicate writes',
 {timeout:20000,skip:process.platform==='win32'},async()=>{
 const root=await mkdtemp(join(tmpdir(),'factory-delivery-crash-'));
 const db=join(root,'state.sqlite'),remotePath=join(root,'remote.json');
 const base='a'.repeat(40),tree='b'.repeat(40),sha='c'.repeat(40),repository='owner/repo';
 const spec={version:1,id:'delivery-crash',role:'dev',goal:'synthetic recovery control',deps:[],repository,baseCommit:base,allowedPaths:['index.js'],testPlanId:'control',limits:{maxAttempts:2,maxReviewAttempts:3,deadlineMs:20000,maxPatchBytes:100}};
 const patch='known synthetic control patch';
 let store=new SQLiteStore(db),child,exited;
 try{
  await store.transact(s=>enqueueSpec(s,spec));
  const task=await store.transact(s=>claim(s,'dev','synthetic-worker',Date.now(),10000));
  const artifact={version:2,kind:'repository-patch',taskId:spec.id,attemptId:task.attemptId,repository,baseCommit:base,patch,patchSha256:createHash('sha256').update(patch).digest('hex'),candidateTree:tree,changedPaths:['index.js']};
  await store.transact(s=>submit(s,task.id,task.token,JSON.stringify(artifact),Date.now()));
  const review=await store.transact(s=>reserveReview(s,'dev','synthetic-F',Date.now(),10000));
  const evidence={...artifact,version:1,verifierId:'synthetic-F',kind:'acceptance',commands:[{status:'passed',exitCode:0}],tests:{passed:1,failed:0,skipped:0}};
  await store.transact(s=>finishReview(s,task.id,review.reviewToken,Date.now(),true,JSON.stringify(evidence),2));
  writeFileSync(remotePath,JSON.stringify({base,tree,sha,head:null,prs:[],pushes:0,creates:0}),{flush:true});
  const source=`
   import {readFileSync,writeFileSync} from 'node:fs';
   import {SQLiteStore} from ${JSON.stringify(new URL('../src/sqlite-store.mjs',import.meta.url).href)};
   import {deliverDurable} from ${JSON.stringify(new URL('../src/github-delivery.mjs',import.meta.url).href)};
   const remote=(${syntheticRemote.toString()})(process.argv[2],readFileSync,writeFileSync);
   const store=new SQLiteStore(process.argv[1]);
   await deliverDurable({store,taskId:'delivery-crash',owner:'original-C',ttlMs:1500,allowlist:['owner/repo'],approvedVerifierIds:['synthetic-F'],remote,prepare:async()=>({tree:'${tree}',sha:'${sha}',parent:'${base}'}),baseBranch:'main',requiredChecks:['test'],beforeFinish:async result=>{setInterval(()=>{},1000);process.send({result});await new Promise(()=>{});}});
  `;
  const env={...process.env};delete env.NODE_TEST_CONTEXT;
  child=spawn(process.execPath,['--input-type=module','-e',source,db,remotePath],{env,stdio:['ignore','ignore','inherit','ipc']});
  exited=once(child,'exit');
  const [message]=await Promise.race([once(child,'message'),exited.then(()=>{throw Error('delivery exited before crash boundary');})]);
  assert.equal(message.result.state,'delivered');
  assert.equal(message.result.checkedCommit,sha);
  const key=deliveryKey(spec);
  const old=await store.transact(s=>getDelivery(s,key));
  assert.equal(old.state,'delivering');
  assert.equal(child.exitCode,null);
  assert.ok(child.kill('SIGKILL'));
  assert.equal((await exited)[1],'SIGKILL');
  store.close();store=new SQLiteStore(db);
  assert.equal((await store.transact(s=>getDelivery(s,key))).token,old.token);
  await delay(Math.max(0,old.expiresAt-Date.now()+30));
  const args={store,taskId:spec.id,owner:'replacement-C',ttlMs:10000,allowlist:[repository],approvedVerifierIds:['synthetic-F'],remote:syntheticRemote(remotePath,readFileSync,writeFileSync),prepare:async()=>{throw Error('existing remote commit must be reused');},baseBranch:'main',requiredChecks:['test']};
  const recovered=await deliverDurable(args);
  assert.equal(recovered.state,'delivered');
  assert.equal(recovered.checkedCommit,sha);
  assert.equal(recovered.prNumber,1);
  await assert.rejects(store.transact(s=>finishDelivery(s,key,old.token,Date.now(),{state:'pending',failure:'stale writer'})),/stale delivery/);
  assert.deepEqual(await deliverDurable(args),recovered);
  const remoteState=JSON.parse(readFileSync(remotePath,'utf8'));
  assert.equal(remoteState.pushes,1);
  assert.equal(remoteState.creates,1);
  assert.equal(remoteState.prs.length,1);
  store.close();store=new SQLiteStore(db);
  const saved=await store.transact(s=>getDelivery(s,key));
  assert.equal(saved.state,'delivered');assert.equal(saved.checkedCommit,sha);
  console.log(JSON.stringify({kind:'sqlite-process-crash-synthetic-remote',signal:'SIGKILL',checkedCommit:sha,pushes:1,prs:1,staleRejected:true,reopenedDelivered:true}));
 }finally{
  if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}
  store.close();await rm(root,{recursive:true,force:true});
 }
});
