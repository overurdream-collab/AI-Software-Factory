import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm,rename,symlink,lstat,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {enqueueSpec} from '../src/attempt-store.mjs';
import {claim} from '../src/leases.mjs';
import {createWorkspace,git} from '../src/workspace.mjs';
import {repairRepository} from '../src/repository-worker.mjs';
import {createRegisteredWorkspace,cleanupRegisteredWorkspace,reconcileWorkspaces} from '../src/workspace-registry.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const url=file=>new URL('../src/'+file,import.meta.url).href;
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'factory-workspace-')),repo=join(root,'repo'),work=join(root,'work'),db=join(root,'state.sqlite');
 await mkdir(repo);await mkdir(work);await git(repo,['init','-q']);
 await git(repo,['config','user.email','control@example.invalid']);await git(repo,['config','user.name','Control']);
 await writeFile(join(repo,'math.mjs'),'export const add=(a,b)=>a-b;\n');
 await git(repo,['add','math.mjs']);await git(repo,['commit','-qm','broken fixture']);const base=(await git(repo,['rev-parse','HEAD'])).trim();
 t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new SQLiteStore(db);
 for(const id of ['crashed','live'])await store.transact(s=>enqueueSpec(s,{version:1,id,role:'dev',goal:'repair fixture',deps:[],repository:'owner/repo',baseCommit:base,allowedPaths:['math.mjs'],testPlanId:'control',limits:{maxAttempts:2,maxReviewAttempts:2,deadlineMs:30000,maxPatchBytes:16384}}));
 return {root,repo,work,db,base,store};
}
const context=(store,task,clock=Date.now)=>({store,taskId:task.id,attemptId:task.attemptId,leaseToken:task.token,owner:task.worker,clock});

test('repository repair commits artifact evidence before its registered checkout cleanup',async t=>{
 const f=await fixture(t),store=f.store;
 try{
  const task=await store.transact(s=>claim(s,'dev','worker',Date.now(),60000,2));
  const spec=await store.transact(s=>s.specs[task.id]);let recorded=false;
  const artifact=await repairRepository({spec,attemptId:task.attemptId,repositoryPath:f.repo,root:f.work,workspaceContext:context(store,task),
   // Named deterministic controls: this test verifies lifecycle ordering, not model quality.
   generate:async()=> 'export const add=(a,b)=>a+b;\n',testPlan:{id:spec.testPlanId,commands:[{argv:['synthetic-control'],cwd:'.'}]},
   runProject:async({workspace,commands})=>({commands:commands.map(c=>({...c,exitCode:0})),...await (async()=>{
    const source=await readFile(join(workspace,'math.mjs'),'utf8');return {commands:commands.map(c=>({...c,exitCode:source.includes('a+b')?0:1}))};
   })()}),
   onArtifact:async value=>{
    await store.transact(s=>{
     assert.equal(s.workspaceRegistry[0].status,'active');
     s.repositoryEvidence??=[];s.repositoryEvidence.push({phase:'candidate-ready',artifact:value,artifactSha256:hash(value)});
    });recorded=true;
   }});
  assert.equal(recorded,true);
  const state=await store.transact(s=>structuredClone(s)),row=state.workspaceRegistry[0];
  assert.equal(row.status,'cleaned');assert.equal(row.cleanupEvidence.artifact,artifact);
  assert.equal(state.repositoryEvidence[0].artifactSha256,hash(artifact));await assert.rejects(access(row.path));
 }finally{store.close();}
});

test('real SIGKILL cleanup preserves interrupted patch and live/foreign workspaces; retry stores artifact before deletion',{timeout:40000},async t=>{
 const f=await fixture(t);let store=f.store,child,exited,liveWorkspace;
 const source=`
  import {writeFile} from 'node:fs/promises';
  import {SQLiteStore} from ${JSON.stringify(url('sqlite-store.mjs'))};
  import {claim} from ${JSON.stringify(url('leases.mjs'))};
  import {renew} from ${JSON.stringify(url('heartbeat.mjs'))};
  import {createWorkspace} from ${JSON.stringify(url('workspace.mjs'))};
  const [db,repo,root,base]=process.argv.slice(1),store=new SQLiteStore(db);
  const ttl=10000;
  const task=await store.transact(s=>claim(s,'dev','killed-owner',Date.now(),ttl,2));
  // Keep the pre-kill ownership valid while the parent creates the live and
  // foreign controls, even when a real model consumes the available CPU.
  setInterval(()=>store.transact(s=>renew(s,{id:task.id,token:task.token,owner:task.worker,now:Date.now(),ttl})).catch(()=>process.exit(1)),500);
  const w=await createWorkspace({root,repositoryPath:repo,baseCommit:base,workspaceContext:{store,taskId:task.id,attemptId:task.attemptId,leaseToken:task.token,owner:task.worker}});
  await writeFile(w.workspace+'/math.mjs','export const add=(a,b)=>a+b;\\n');
  setInterval(()=>{},1000);process.send({task,workspace:w.workspace,id:w.workspaceId});
 `;
 try{
  const env={...process.env};delete env.NODE_TEST_CONTEXT;
  child=spawn(process.execPath,['--input-type=module','-e',source,f.db,f.repo,f.work,f.base],{env,stdio:['ignore','ignore','inherit','ipc']});exited=once(child,'exit');
  const [old]=await Promise.race([once(child,'message'),exited.then(()=>{throw Error('worker exited before workspace creation');})]);
  const live=await store.transact(s=>claim(s,'dev','live-owner',Date.now(),60000,2));
  liveWorkspace=await createWorkspace({root:f.work,repositoryPath:f.repo,baseCommit:f.base,workspaceContext:context(store,live)});
  const foreign=join(f.work,'factory-workspace-'+randomUUID());await mkdir(foreign);await writeFile(join(foreign,'keep'),'foreign');
  assert.ok(child.kill('SIGKILL'));assert.equal((await exited)[1],'SIGKILL');
  const killedTask=await store.transact(s=>structuredClone(s.tasks.find(task=>task.id===old.task.id)));
  assert.ok(killedTask.expiresAt>Date.now(),'pre-expiry preservation control must execute before the real lease expires');
  assert.deepEqual(await reconcileWorkspaces({store,allowedRoots:[f.work]}),[]);
  store.close();store=new SQLiteStore(f.db);
  await delay(Math.max(0,killedTask.expiresAt-Date.now()+30));
  assert.ok(Date.now()>killedTask.expiresAt,'reclamation control must execute after the real lease expires');
  const replacement=await store.transact(s=>claim(s,'dev','replacement',Date.now(),60000,2));
  assert.equal(replacement.id,old.task.id);assert.notEqual(replacement.attemptId,old.task.attemptId);
  await assert.rejects(cleanupRegisteredWorkspace({store,id:old.id,allowedRoots:[f.work],ownerContext:context(store,old.task)}),/stale workspace cleanup owner/);
  const cleaned=await reconcileWorkspaces({store,allowedRoots:[f.work]});assert.equal(cleaned.length,1);assert.equal(cleaned[0].status,'cleaned');
  await assert.rejects(access(old.workspace));await access(liveWorkspace.workspace);assert.equal(await readFile(join(foreign,'keep'),'utf8'),'foreign');
  const record=await store.transact(s=>s.workspaceRegistry.find(r=>r.id===old.id));
  assert.equal(record.cleanupEvidence.kind,'interrupted-patch');assert.match(record.cleanupEvidence.patch,/\+export const add=\(a,b\)=>a\+b/);
  assert.equal(record.cleanupEvidence.patchSha256,hash(record.cleanupEvidence.patch));
  const retry=await createWorkspace({root:f.work,repositoryPath:f.repo,baseCommit:f.base,workspaceContext:context(store,replacement)});
  await writeFile(join(retry.workspace,'math.mjs'),'export const add=(a,b)=>a+b;\n');await git(retry.workspace,['add','math.mjs']);
  const patch=await git(retry.workspace,['diff','--cached','--binary',f.base,'--']);
  const artifact=JSON.stringify({taskId:replacement.id,attemptId:replacement.attemptId,patch,patchSha256:hash(patch),candidateTree:(await git(retry.workspace,['write-tree'])).trim()});
  await retry.cleanup({artifact,reason:'completed-repair'});await assert.rejects(access(retry.workspace));
  store.close();store=new SQLiteStore(f.db);
  const saved=await store.transact(s=>s.workspaceRegistry.find(r=>r.id===retry.workspaceId));
  assert.equal(saved.status,'cleaned');assert.equal(saved.cleanupEvidence.artifact,artifact);assert.equal(saved.cleanupEvidence.artifactSha256,hash(artifact));
  console.log(JSON.stringify({kind:'workspace-process-crash',signal:'SIGKILL',interruptedPatchPreserved:true,livePreserved:true,foreignPreserved:true,staleRejected:true,retryArtifactPreserved:true}));
 }finally{if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}store.close();}
});

test('cleanup rejects replaced directory, symlink content and swapped authorized root',async t=>{
 const f=await fixture(t),store=f.store;let now=100;
 try{
  const task=await store.transact(s=>claim(s,'dev','owner',now,10,2));
  const w=await createWorkspace({root:f.work,repositoryPath:f.repo,baseCommit:f.base,workspaceContext:context(store,task,()=>now)});
  const wrapper=dirname(w.workspace),held=join(f.root,'held'),outside=join(f.root,'outside');await mkdir(outside);await writeFile(join(outside,'keep'),'untouched');
  now=111;
  assert.equal((await reconcileWorkspaces({store,allowedRoots:[outside],clock:()=>now}))[0].status,'blocked');await access(w.workspace);
  await rename(wrapper,held);await mkdir(wrapper);await writeFile(join(wrapper,'.owner.json'),await readFile(join(held,'.owner.json')));await mkdir(join(wrapper,'content'));await writeFile(join(wrapper,'foreign'),'keep');
  assert.equal((await reconcileWorkspaces({store,allowedRoots:[f.work],clock:()=>now}))[0].status,'blocked');assert.equal(await readFile(join(wrapper,'foreign'),'utf8'),'keep');
  await rm(wrapper,{recursive:true});await rename(held,wrapper);
  await rm(join(wrapper,'content'),{recursive:true});await symlink(outside,join(wrapper,'content'));
  assert.equal((await reconcileWorkspaces({store,allowedRoots:[f.work],clock:()=>now}))[0].status,'blocked');assert.equal(await readFile(join(outside,'keep'),'utf8'),'untouched');assert.equal((await lstat(join(wrapper,'content'))).isSymbolicLink(),true);
  const original=join(f.root,'original-root');await rename(f.work,original);await symlink(outside,f.work);
  assert.equal((await reconcileWorkspaces({store,allowedRoots:[f.work],clock:()=>now}))[0].status,'blocked');assert.equal(await readFile(join(outside,'keep'),'utf8'),'untouched');
 }finally{store.close();}
});

test('precreation path collision remains foreign and cannot be cleaned by a reserved record',async t=>{
 const f=await fixture(t),store=f.store;let now=100,calls=0,collision;
 try{
  const task=await store.transact(s=>claim(s,'dev','owner',now,10,2));
  const collidingStore={transact:async fn=>{
   const result=await store.transact(fn);
   if(++calls===1){
    const record=await store.transact(s=>s.workspaceRegistry[0]);collision=dirname(record.path);
    await mkdir(collision);await writeFile(join(collision,'foreign'),'preserve');
   }
   return result;
  }};
  await assert.rejects(createRegisteredWorkspace({root:f.work,workspaceContext:context(collidingStore,task,()=>now),kind:'checkout',baseCommit:f.base}),/EEXIST/);
  now=111;
  assert.equal((await reconcileWorkspaces({store,allowedRoots:[f.work],clock:()=>now}))[0].status,'blocked');
  assert.equal(await readFile(join(collision,'foreign'),'utf8'),'preserve');
 }finally{store.close();}
});

test('expired preregistration cannot create late and missing records are not silently finalized',async t=>{
 const f=await fixture(t),store=f.store;let now=100,calls=0;
 try{
  const task=await store.transact(s=>claim(s,'dev','late-owner',now,10,2));
  const delayedStore={transact:async fn=>{const result=await store.transact(fn);if(++calls===1)now=111;return result;}};
  await assert.rejects(createRegisteredWorkspace({root:f.work,workspaceContext:context(delayedStore,task,()=>now),kind:'checkout',baseCommit:f.base}),/stale workspace creation/);
  const record=await store.transact(s=>s.workspaceRegistry[0]);assert.equal(record.status,'reserved');await assert.rejects(access(record.path));
  assert.deepEqual(await reconcileWorkspaces({store,allowedRoots:[f.work],clock:()=>now}),[{id:record.id,status:'preserved'}]);
  const retained=await store.transact(s=>s.workspaceRegistry[0]);assert.equal(retained.status,'reserved');assert.equal(retained.cleanedAt,undefined);
  await assert.rejects(createRegisteredWorkspace({root:f.work,workspaceContext:context(store,task,()=>now)}),/stale workspace lease/);
 }finally{store.close();}
});
