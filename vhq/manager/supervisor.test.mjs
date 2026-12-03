import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openManager} from './manager.mjs';
import {stableChildId,verifyWorkerArtifact} from './supervisor.mjs';
const source='export function StatusBadge(){return null;}';
const cleanPlan={objective:'Test one profile',blockers:[],supervision:'Reconcile evidence before handoff',jobs:[
 {id:'gen',role:'G',task:'react-component',objective:'Generate',acceptance:'Strict React suite',after:[]},
 {id:'security',role:'S',task:'static-defense',objective:'Inspect',acceptance:'Bound to file',after:['gen']},
 {id:'gate',role:'F',task:'verify-outputs',objective:'Prove',acceptance:'Validated child result and scanner proof',after:['gen','security']},
 {id:'receipt',role:'C',task:'handoff-local',objective:'Deliver locally',acceptance:'Same verified bytes',after:['gate']}
]};
const hash=x=>createHash('sha256').update(x).digest('hex');
function worker(initial=source){
 const seen=new Map(),jobs=new Map(),artifacts=new Map(),attempts=[],effects=[];
 return {
  attempts,effects,seen,jobs,artifacts,
  orders:{
   submit(id,task){
    attempts.push(id);
    if(seen.has(id))return {order:seen.get(id),duplicate:true};
    const order={id,task,state:'completed',jobId:randomUUID()};
    seen.set(id,order);effects.push(id);
    jobs.set(order.jobId,{id:order.jobId,kind:'coding',profile:'react',state:'complete',result:{agent:'frontend',status:'pass',profile:'react',evidence:{status:'pass',profile:'react',plan:'react-tsc-render-v1',tests:4,runtime:'docker-offline',imageId:'sha256:'+'a'.repeat(64),sourceDigest:hash(initial)}}});
    artifacts.set(order.jobId,{filename:'StatusBadge.tsx',contents:initial});
    return {order};
   },
   get(id){return seen.get(id)??null;}
  },
  assurance:{getJob:id=>jobs.get(id),artifact:id=>artifacts.get(id)}
 };
}
test('one manager intent automatically dispatches G, independently reviews S/F, and hands off C',async t=>{
 const fake=worker(),m=openManager({databasePath:':memory:',...fake,autoTick:false,plan:async({profile,brief})=>{
  assert.equal(brief,'right brief');assert.equal(profile.id,'react-proof');return cleanPlan;
 }});t.after(()=>m.close());
 const id=randomUUID();
 assert.equal(m.submit(id,'right brief','react-proof').order.state,'planning');
 assert.equal(m.submit(id,'right brief','react-proof').duplicate,true);
 assert.equal(m.submit(id,'right brief','flutter-proof').error,'manager-id-conflict');
 await m.waitForIdle();assert.equal(m.get(id).state,'supervising');
 for(let i=0;i<10;i++)m.tick();
 const x=m.get(id);
 assert.equal(x.state,'completed');
 assert.deepEqual(fake.effects,[stableChildId(id,'gen')]);
 assert.equal(x.execution.receipt.artifacts[0].sha256,hash(source));
 assert.equal(x.execution.receipt.published,false);
 const workerId=x.execution.receipt.artifacts[0].workerJobId;
 assert.equal(m.download(id,workerId).contents,source);
 fake.artifacts.get(workerId).contents+='corrupted';
 assert.equal(m.download(id,workerId),null);
 assert.deepEqual(x.execution.steps.map(y=>[y.role,y.state]),[['G','passed'],['S','passed'],['F','passed'],['C','passed']]);
});
test('manager reconciles persisted intent after restart, including an accepted child before manager checkpoint',async t=>{
 const p=await mkdtemp(join(tmpdir(),'manager-supervisor-'));t.after(()=>rm(p,{recursive:true,force:true}));
 const workerState=worker(),db=join(p,'data.sqlite'),id=randomUUID(),options={databasePath:db,...workerState,autoTick:false,plan:async()=>cleanPlan};
 const first=openManager(options);
 first.submit(id,'scope','react-proof');await first.waitForIdle();first.tick();
 assert.equal(first.get(id).execution.steps[0].state,'intent');
 const child=stableChildId(id,'gen');workerState.orders.submit(child,'react-component');
 first.close();
 const restarted=openManager(options);t.after(()=>restarted.close());
 for(let i=0;i<10;i++)restarted.tick();
 assert.equal(restarted.get(id).state,'completed');
 assert.deepEqual(workerState.effects,[child]);
 assert.deepEqual(workerState.attempts,[child,child]);
});
test('wrong artifact evidence, early handoff, and open brief cannot dispatch or publish',async t=>{
 const fake=worker(),m=openManager({databasePath:':memory:',...fake,autoTick:false,plan:async()=>cleanPlan});t.after(()=>m.close());
 const id=randomUUID();m.submit(id,'bound','react-proof');await m.waitForIdle();m.tick();m.tick();
 const order=fake.seen.get(stableChildId(id,'gen'));fake.artifacts.get(order.jobId).contents+='changed';
 for(let i=0;i<8;i++)m.tick();
 assert.equal(m.get(id).state,'blocked');assert.equal(m.get(id).execution.receipt,null);
 const id2=randomUUID();m.submit(id2,'unrestricted');await m.waitForIdle();
 assert.equal(m.get(id2).state,'blocked');assert.equal(m.get(id2).execution,null);
 assert.equal(fake.effects.length,1);
});
test('same-byte defensive finding stops all later steps and redacts actual token',async t=>{
 const suspicious='const k="ghp_'+'q'.repeat(35)+'";';
 const fake=worker(suspicious),m=openManager({databasePath:':memory:',...fake,autoTick:false,plan:async()=>cleanPlan});t.after(()=>m.close());
 const id=randomUUID();m.submit(id,'scope','react-proof');await m.waitForIdle();for(let i=0;i<8;i++)m.tick();
 const r=m.get(id);
 assert.equal(r.state,'failed');assert.equal(r.execution.receipt,null);
 assert.equal(r.execution.steps[1].proof.findings[0].rule,'github-token');
 assert.equal(JSON.stringify(r).includes(suspicious),false);
});
test('no blind retry after invalid plan and missing evidence',async t=>{
 let calls=0;
 const fake=worker(),m=openManager({databasePath:':memory:',...fake,autoTick:false,plan:async()=>{
  calls++;return {...cleanPlan,jobs:cleanPlan.jobs.map(j=>j.role==='C'?{...j,after:[]}:j)};
 }});t.after(()=>m.close());
 const id=randomUUID();m.submit(id,'scope','react-proof');await m.waitForIdle();m.tick();
 assert.equal(calls,2);assert.equal(m.get(id).state,'blocked');assert.equal(fake.effects.length,0);
 assert.equal(verifyWorkerArtifact({order:{state:'completed'},job:{result:{status:'pass'}}}),null);
});
test('configured profile cannot ask model or dispatch before trusted host preflight passes',async t=>{
 const fake=worker();let calls=0;
 const m=openManager({databasePath:':memory:',...fake,autoTick:false,preflight:async p=>{assert.equal(p.id,'react-proof');return {ok:false};},plan:async()=>{calls++;return cleanPlan;}});
 t.after(()=>m.close());const id=randomUUID();m.submit(id,'scope','react-proof');await m.waitForIdle();m.tick();
 assert.equal(calls,0);assert.equal(m.get(id).reason,'profile-preflight-blocked');assert.deepEqual(fake.effects,[]);
});
test('manager receives trusted environment readiness separately from brief',async t=>{
 const fake=worker(),proof={ok:true,model:true,checks:[{task:'react-component',configured:true,imagePresent:true}]};
 const m=openManager({databasePath:':memory:',...fake,autoTick:false,preflight:async()=>proof,plan:async x=>{
  assert.deepEqual(x.preflight,proof);return cleanPlan;
 }});t.after(()=>m.close());const id=randomUUID();m.submit(id,'scope','react-proof');await m.waitForIdle();
 assert.equal(m.get(id).state,'supervising');
});

test('supervisor forwards the actual owner brief as stable task data rather than only a catalog key',async t=>{
 const fake=worker();let received;
 const submit=fake.orders.submit;
 fake.orders.submit=(id,key,intent)=>{received=intent;return submit(id,key);};
 const m=openManager({databasePath:':memory:',...fake,autoTick:false,plan:async()=>cleanPlan});t.after(()=>m.close());
 const id=randomUUID(),brief='Owner requirement must reach the assigned specialist';
 m.submit(id,brief,'react-proof');await m.waitForIdle();m.tick();m.tick();
 assert.equal(received.brief,brief);assert.equal(received.parentOrderId,id);assert.equal(received.task,'react-component');
 assert.equal(received.objective,cleanPlan.jobs[0].objective);assert.equal(received.acceptance,cleanPlan.jobs[0].acceptance);
 assert.match(received.digest,/^[a-f0-9]{64}$/);
});

function buildWorker(){
 const w=worker(),revision='b'.repeat(40),patch='diff --git a/fixtures/app-pilot/server.mjs b/fixtures/app-pilot/server.mjs\n+const safelyBounded = true;\n';
 w.orders.submit=(id,task,intent)=>{
  w.attempts.push(id);if(w.seen.has(id))return {order:w.seen.get(id),duplicate:true};
  const order={id,task,state:'completed',jobId:randomUUID()},candidateTree='c'.repeat(40),patchSha256=hash(patch),taskId='app-live-'+revision.slice(0,12)+'-'+intent.digest.slice(0,16);
  const acceptance={kind:'acceptance',passed:true,verifierId:'app-independent-F',runtime:'docker',repository:'overurdream-collab/AI-Software-Factory',baseCommit:revision,candidateTree,patchSha256,taskId,tests:{total:7,passed:7,failed:0,skipped:0,todo:0}};
  const browserAcceptance={version:1,passed:true,verifierId:'app-browser-F',testedTree:candidateTree,patchSha256,tests:{total:4,passed:4,failed:0,skipped:0}};
  w.seen.set(id,order);w.effects.push(id);
  w.jobs.set(order.jobId,{id:order.jobId,kind:'coding',profile:null,state:'complete',result:{agent:'coding',status:'pass',runtime:'docker',testsPassed:7,revision,baseCommit:revision,candidateTree,patchSha256,artifactSha256:'d'.repeat(64),published:false,independentAccepted:true,intentDigest:intent.digest,checkpointPath:'/private/checkpoint',taskId,acceptance,browserAcceptance}});
  w.artifacts.set(order.jobId,{filename:'factory-candidate.patch',contents:patch});return {order};
 };
 return w;
}
const deliveryPlan={...cleanPlan,jobs:cleanPlan.jobs.map(j=>j.role==='G'?{...j,role:'B',task:'build-pilot'}:j.role==='C'?{...j,task:'handoff-github'}:j)};
function deliveryResult({orderId,artifacts},status='delivered'){
 const p=artifacts[0],head='e'.repeat(40);
 return {orderId,status,repository:'overurdream-collab/AI-Software-Factory',baseCommit:p.baseCommit,candidateTree:p.candidateTree,artifactSha256:p.artifactSha256,independentAccepted:true,merged:false,published:status==='delivered',...(status==='delivered'?{delivery:{state:'delivered',commitSha:head,checkedCommit:head,prNumber:50,prUrl:'https://github.com/overurdream-collab/AI-Software-Factory/pull/50'}}:{})};
}
async function tickAll(m,n=16){for(let i=0;i<n;i++){m.tick();await new Promise(resolve=>setImmediate(resolve));}}
test('GitHub handoff waits honestly for a writer and resumes only C after restart without regenerating B',async t=>{
 const root=await mkdtemp(join(tmpdir(),'manager-delivery-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const w=buildWorker(),id=randomUUID(),opts={databasePath:join(root,'manager.sqlite'),...w,autoTick:false,plan:async()=>deliveryPlan};
 const first=openManager({...opts,delivery:async request=>deliveryResult(request,'accepted-awaiting-delivery')});
 first.submit(id,'Repair the bounded task app','build-delivery');await first.waitForIdle();await tickAll(first);
 assert.equal(first.get(id).state,'blocked');assert.equal(first.get(id).reason,'accepted-awaiting-delivery');
 assert.equal(first.get(id).execution.receipt.published,false);first.close();
 let delivered=0;const restarted=openManager({...opts,delivery:async request=>{delivered++;return deliveryResult(request);}});t.after(()=>restarted.close());
 assert.equal(restarted.reconcileDelivery(id).reconciling,true);await tickAll(restarted);
 assert.equal(restarted.get(id).state,'completed');assert.equal(delivered,1);assert.equal(w.effects.length,1);
 assert.equal(restarted.get(id).execution.receipt.delivery.checkedCommit,'e'.repeat(40));
});
test('wrong head or absent browser attestation prevents a completed manager delivery',async t=>{
 const w=buildWorker(),m=openManager({databasePath:':memory:',...w,autoTick:false,plan:async()=>deliveryPlan,delivery:async request=>{const r=deliveryResult(request);r.delivery.checkedCommit='f'.repeat(40);return r;}});t.after(()=>m.close());
 const id=randomUUID();m.submit(id,'Repair the bounded task app','build-delivery');await m.waitForIdle();await tickAll(m);
 assert.equal(m.get(id).state,'blocked');assert.equal(m.get(id).execution.receipt,null);
 const job=[...w.jobs.values()][0],order=[...w.seen.values()][0],artifact=w.artifacts.get(job.id);
 delete job.result.browserAcceptance;
 assert.equal(verifyWorkerArtifact({order,job,artifact,task:'build-pilot',contract:{kind:'coding',profile:null}}),null);
});
