import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {openWorkOrders} from './orders.mjs';
import {createDashboard} from '../dashboard-server.mjs';
import {createReadiness} from './readiness.mjs';

function worker(){
 const jobs=new Map(),calls=[];
 return {calls,jobs,start(kind,profile){
  const job={id:randomUUID(),kind,profile,state:'running'};calls.push(job);jobs.set(job.id,job);return job;
 },getJob:id=>jobs.get(id)};
}
test('stable ID, allowlisted handoff, serial order and real result propagation',t=>{
 const a=worker(),q=openWorkOrders({databasePath:':memory:',assurance:a,autoTick:false});
 t.after(()=>q.close());
 const id=randomUUID(),id2=randomUUID();
 assert.equal(q.submit(id,'react-component').order.state,'queued');
 assert.equal(q.submit(id,'react-component').duplicate,true);
 assert.equal(q.submit(id,'build-pilot').error,'id-conflict');
 assert.equal(q.submit(id2,'unexpected-task').error,'invalid-order');
 assert.equal(q.submit(id2,'review-pilot').order.state,'queued');
 q.tick();q.tick();assert.equal(a.calls.length,1);assert.equal(a.calls[0].profile,'react');
 let j=a.calls[0];Object.assign(j,{state:'complete',result:{agent:'frontend',status:'pass',artifactAvailable:true}});
 q.tick();assert.equal(a.calls.length,2);assert.equal(a.calls[1].kind,'review');
 j=a.calls[1];Object.assign(j,{state:'complete',result:{release:{status:'not-ready'},security:{status:'pass'},qa:{status:'pass'}}});
 q.tick();
 const [review,ui]=q.snapshot().orders;
 assert.equal(review.state,'failed');assert.equal(review.evidence.verdict,'not-ready');
 assert.equal(ui.state,'completed');assert.equal(ui.evidence.artifactAvailable,true);
 assert.deepEqual(ui.events.map(e=>e.state),['queued','dispatching','running','completed']);
});
test('interrupted handoff is retained but never sent again',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'vhq-orders-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const databasePath=join(dir,'q.sqlite'),a=worker();
 const first=openWorkOrders({databasePath,assurance:a,autoTick:false});const id=randomUUID();
 first.submit(id,'build-pilot');first.close();
 const db=new DatabaseSync(databasePath);db.prepare("UPDATE work_orders SET state='dispatching' WHERE id=?").run(id);db.close();
 const second=openWorkOrders({databasePath,assurance:a,autoTick:false});t.after(()=>second.close());
 second.tick();assert.equal(a.calls.length,0);assert.equal(second.snapshot().orders[0].state,'blocked');assert.match(second.snapshot().orders[0].reason,/لا إعادة/);
});
test('unconfigured worker and incomplete result cannot be reported accepted',t=>{
 const a={start:()=>({error:'coding-unconfigured'}),getJob:()=>null};
 const q=openWorkOrders({databasePath:':memory:',assurance:a,autoTick:false});t.after(()=>q.close());
 q.submit(randomUUID(),'flutter-component');q.tick();
 assert.equal(q.snapshot().orders[0].state,'blocked');
 assert.equal(q.health(),true);
});
test('authenticated order API rejects commands and keeps duplicate requests idempotent',async t=>{
 const a=worker(),q=openWorkOrders({databasePath:':memory:',assurance:a,autoTick:false});t.after(()=>q.close());
 const token='k'.repeat(40);
 const server=createDashboard({registry:{},repository:'owner/repo',token,expiresAt:Date.now()+60000,workOrders:q});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+'/api/work-orders';
 const req=(x,auth=token)=>fetch(url,{method:'POST',headers:{authorization:'Bearer '+auth,'content-type':'application/json'},body:JSON.stringify(x)});
 const body={id:randomUUID(),task:'react-component',confirm:'queue-authorized-task'};
 assert.equal((await req(body,'bad')).status,401);
 assert.equal((await req({...body,command:'ignored'})).status,400);
 assert.equal((await req(body)).status,202);
 assert.equal((await req(body)).status,200);
 assert.equal(q.snapshot().orders.length,1);
});
test('historical evidence never promotes unconfigured local workers or automatic delivery',async()=>{
 const r=createReadiness({assurance:{snapshot:()=>({codingConfigured:false,jobs:[]})},orders:{health:()=>true,snapshot:()=>({orders:[]})},frontendImages:{},inspectImage:async()=>false,fetchImpl:async()=>new Response('',{status:503})});
 const report=await r(),byId=Object.fromEntries(report.roles.map(x=>[x.id,x]));
 assert.equal(byId.B.state,'blocked');assert.equal(byId.G.state,'blocked');assert.equal(byId.C.state,'manual');assert.equal(byId.D.state,'operational');
 assert.equal(byId.F.state,'blocked');assert.ok(byId.G.previousReact);
});
test('manager preflight checks exact configured model and the profile image',async()=>{
 const {createManagerPreflight}=await import('./readiness.mjs');
 const {selectManagerProfile}=await import('../manager/profiles.mjs');
 const pin='dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364',image='sha256:'+'a'.repeat(64);
 const ready=createManagerPreflight({assurance:{snapshot:()=>({frontendProfiles:['flutter']})},frontendImages:{flutter:image},inspectImage:async i=>i===image,fetchImpl:async()=>new Response(JSON.stringify({models:[{name:'qwen2.5-coder:7b',digest:pin}]}))});
 assert.equal((await ready(selectManagerProfile('flutter-proof'))).ok,true);
 assert.equal((await ready(selectManagerProfile('react-proof'))).ok,false);
});
