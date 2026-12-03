import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {SQLiteStore} from '../../src/sqlite-store.mjs';
import {createCheckpointDelivery} from './bridge.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const repository='overurdream-collab/AI-Software-Factory';
const base='a'.repeat(40),tree='b'.repeat(40),head='c'.repeat(40),image='sha256:'+'d'.repeat(64);
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'delivery-bridge-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const spec={version:1,id:'app-live-test',repository,baseCommit:base,allowedPaths:['fixtures/app-pilot/server.mjs'],testPlanId:'task-app-v1',limits:{maxPatchBytes:16384}};
 const patch='diff --git a/fixtures/app-pilot/server.mjs b/fixtures/app-pilot/server.mjs\n';
 const artifact={version:2,kind:'repository-patch',taskId:spec.id,attemptId:'attempt-1',repository,baseCommit:base,patch,patchSha256:sha(patch),candidateTree:tree,changedPaths:spec.allowedPaths};
 const evidence={version:1,kind:'acceptance',verifierId:'app-independent-F',taskId:spec.id,attemptId:artifact.attemptId,repository,baseCommit:base,patchSha256:artifact.patchSha256,candidateTree:tree,passed:true,runtime:'docker',imageDigest:image,commands:[{argv:['node','--test'],cwd:'.',status:'passed',exitCode:0}],tests:{total:7,passed:7,failed:0,skipped:0,todo:0}};
 const context={version:1,spec,artifact,artifactSha256:sha(JSON.stringify(artifact)),sourceRevision:base,baseBranch:'coord/unified-test',imageDigest:image};
 context.browserAcceptance={version:1,passed:true,testedTree:tree,patchSha256:artifact.patchSha256,verifierId:'app-browser-F',imageDigest:image,tests:{total:4,passed:4,failed:0,skipped:0}};
 await writeFile(join(root,'context.json'),JSON.stringify(context),{mode:0o600});
 const store=new SQLiteStore(join(root,'state.sqlite'));
 await store.transact(s=>Object.assign(s,{specs:{[spec.id]:spec},browserAcceptances:[{owner:'app-browser-F',state:'passed',artifactSha256:context.artifactSha256,evidence:JSON.stringify(context.browserAcceptance)}],tasks:[{id:spec.id,state:'accepted',attemptId:artifact.attemptId,artifact:JSON.stringify(artifact)}],attempts:[{taskId:spec.id,attemptId:artifact.attemptId,phase:'review',state:'passed',owner:'app-independent-F',artifactSha256:context.artifactSha256,evidence:JSON.stringify(evidence)}]}));store.close();
 const state={refs:new Map([[context.baseBranch,base]]),prs:[],checks:[],pushes:0,creates:0,prepares:0,verified:0,published:0};
 const remote={ref:async(_r,b)=>state.refs.get(b)??null,commit:async()=>({tree,parent:base}),push:async(q,c)=>{state.pushes++;state.refs.set(q.branch,c.sha);},findPRs:async()=>state.prs,createPR:async q=>{state.creates++;state.prs.push({number:42,state:'open',head:q.head,base,headBranch:q.branch,baseBranch:q.baseBranch,repository,url:'https://github.com/'+repository+'/pull/42'});},checks:async()=>state.checks};
 const deps={sourceHead:async()=>base,remoteFactory:()=>remote,prepareFactory:()=>async()=>{state.prepares++;return {sha:head,tree,parent:base};},
 verifyHead:async()=>{state.verified++;return {...evidence,verifierId:'unified-head-F',testedCommit:head};},
 checkPublisher:async()=>{state.published++;state.checks=[{name:'Factory unified independent acceptance',sha:head,id:123,conclusion:'success'}];return 123;}};
 return {root,spec,artifact,evidence,context,state,deps,args:{checkpointPath:root,repositoryPath:root}};
}
async function mutate(root,fn){const s=new SQLiteStore(join(root,'state.sqlite'));try{await s.transact(fn);}finally{s.close();}}
test('no writer credential retains truthful durable waiting receipt with zero remote calls',async t=>{
 const f=await fixture(t);f.deps.remoteFactory=()=>{assert.fail('must never access remote without credential');};
 const receipt=await createCheckpointDelivery(f.deps)(f.args);
 assert.equal(receipt.status,'accepted-awaiting-delivery');assert.equal(receipt.published,false);assert.equal(receipt.independentAccepted,true);
 assert.equal(JSON.parse(await readFile(join(f.root,'delivery-receipt.json'))).artifactSha256,f.context.artifactSha256);
 assert.doesNotMatch(JSON.stringify(receipt),/attempt-1|token/);
});
test('credentialed delivery verifies exact remote head and replay creates one PR',async t=>{
 const f=await fixture(t),deliver=createCheckpointDelivery(f.deps);
 await deliver(f.args);
 const first=await deliver({...f.args,token:'trusted-test-secret'}),second=await deliver({...f.args,token:'trusted-test-secret'});
 assert.equal(first.status,'delivered');assert.equal(first.delivery.checkedCommit,head);assert.equal(second.delivery.prNumber,42);
 assert.deepEqual([f.state.pushes,f.state.creates,f.state.prepares,f.state.verified,f.state.published],[1,1,1,1,1]);
 assert.doesNotMatch(await readFile(join(f.root,'delivery-receipt.json'),'utf8'),/trusted-test-secret/);
});
test('missing independent review blocks before remote writes even if accepted label exists',async t=>{
 const f=await fixture(t);await mutate(f.root,s=>s.attempts=[]);
 await assert.rejects(createCheckpointDelivery(f.deps)({...f.args,token:'secret'}),/independent acceptance missing/);
 assert.equal(f.state.pushes,0);
});
test('manager artifact mismatch is rejected before any remote side effect',async t=>{
 const f=await fixture(t);
 await assert.rejects(createCheckpointDelivery(f.deps)({...f.args,token:'secret',expectedArtifactSha256:'f'.repeat(64)}),/manager artifact binding mismatch/);
 assert.equal(f.state.pushes,0);
});
test('different source revision and artifact corruption fail closed',async t=>{
 const f=await fixture(t);
 await assert.rejects(createCheckpointDelivery({...f.deps,sourceHead:async()=>head})({...f.args,token:'secret'}),/source revision mismatch/);
 await mutate(f.root,s=>{s.tasks[0].artifact+=' ';});
 await assert.rejects(createCheckpointDelivery(f.deps)({...f.args,token:'secret'}),/accepted checkpoint mismatch/);
 assert.equal(f.state.pushes,0);
});
test('wrong exact-head evidence never publishes success and remains recoverable',async t=>{
 const f=await fixture(t);
 await assert.rejects(createCheckpointDelivery({...f.deps,verifyHead:async()=>({...f.evidence,testedCommit:base,verifierId:'unified-head-F'})})({...f.args,token:'secret'}),/head verification identity mismatch/);
 assert.equal(f.state.published,0);assert.equal(f.state.creates,1);
 const recovered=await createCheckpointDelivery(f.deps)({...f.args,token:'secret'});
 assert.equal(recovered.status,'delivered');assert.equal(f.state.creates,1);
});
test('remote branch movement during check reconciliation cannot be marked delivered',async t=>{
 const f=await fixture(t);const original=f.deps.checkPublisher;
 f.deps.checkPublisher=async x=>{await original(x);for(const b of f.state.refs.keys())if(b.startsWith('factory/'))f.state.refs.set(b,'e'.repeat(40));};
 await assert.rejects(createCheckpointDelivery(f.deps)({...f.args,token:'secret'}),/PR mismatch|head changed/);
 assert.equal(f.state.creates,1);
});

test('an unsigned browser success label cannot authorize delivery',async t=>{
 const f=await fixture(t);await mutate(f.root,s=>s.browserAcceptances=[]);
 await assert.rejects(createCheckpointDelivery(f.deps)({...f.args,token:'secret'}),/independent browser acceptance missing/);
 assert.equal(f.state.pushes,0);
});

test('canonical spec identity tolerates serialization property order only',async t=>{
 const f=await fixture(t);await mutate(f.root,s=>{s.specs[f.spec.id]=Object.fromEntries(Object.entries(s.specs[f.spec.id]).reverse());});
 assert.equal((await createCheckpointDelivery(f.deps)(f.args)).status,'accepted-awaiting-delivery');
 await mutate(f.root,s=>s.specs[f.spec.id].testPlanId='unknown-suite');
 await assert.rejects(createCheckpointDelivery(f.deps)({...f.args,token:'secret'}),/accepted checkpoint mismatch/);
 assert.equal(f.state.pushes,0);
});

test('a historical durable receipt cannot hide subsequent remote PR movement',async t=>{
 const f=await fixture(t),deliver=createCheckpointDelivery(f.deps);
 await deliver({...f.args,token:'secret'});
 f.state.prs[0].head='e'.repeat(40);
 await assert.rejects(deliver({...f.args,token:'secret'}),/delivered PR identity changed/);
 assert.equal(f.state.creates,1);
});
