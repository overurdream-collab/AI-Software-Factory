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
