import {test} from 'node:test';
import {strict as a} from 'node:assert';
import {once} from 'node:events';
import {createDashboard} from '../dashboard-server.mjs';
import {openAssurance,recoverQa,PILOT} from './service.mjs';

const base=PILOT;
const url='https://github.com/'+base.repository+'/actions/runs/'+base.workflowRun;
const success={id:base.checkId,head_sha:base.revision,name:base.checkName,app:{slug:'github-actions'},details_url:url,status:'completed',conclusion:'success',
 output:{summary:JSON.stringify({testedCommit:base.revision,candidateTree:base.candidateTree,tests:{total:7,passed:7,failed:0,skipped:0,todo:0}})}};
const recover=(json)=>recoverQa({fetchImpl:async()=>new Response(JSON.stringify(json))});
test('QA requires exact immutable SHA, app, identity, tree and total of passing cases',async()=>{
 a.equal((await recover(success)).status,'pass');
 a.equal((await recover({...success,head_sha:'a'.repeat(40)})).status,'blocked');
 a.equal((await recover({...success,app:{slug:'other'}})).status,'blocked');
 a.equal((await recover({...success,output:{summary:'tampered'}})).status,'blocked');
 a.equal((await recover({...success,conclusion:'failure'})).status,'fail');
 a.equal((await recoverQa({fetchImpl:async()=>new Response('',{status:429})})).status,'blocked');
});
test('persisted jobs combine independent results and enforce known product gaps',async t=>{
 const results=await recover(success);
 const securityRunner=async({revision})=>({agent:'security',revision,status:'pass',checks:[{id:'static',status:'pass'}]});
 const store=openAssurance({repositoryPath:'.',databasePath:':memory:',securityRunner,qaRunner:async()=>results,dispatch:async()=>({agent:'coding',status:'blocked'})});
 t.after(()=>store.close());
 a.equal(store.snapshot().scope,'pilot-only');
 const job=store.start('review');a.equal(job.state,'running');a.equal(store.start('review').error,'already-running');
 await store.waitForIdle();
 const rec=store.snapshot().jobs[0];a.equal(rec.result.qa.status,'pass');a.equal(rec.result.security.status,'pass');
 a.equal(rec.result.release.status,'not-ready');a.equal(rec.result.production.status,'blocked');
 store.start('coding');await store.waitForIdle();a.equal(store.snapshot().jobs[0].state,'blocked');
});
test('dashboard route uses bearer token, rejects caller-defined scope and starts approved jobs',async t=>{
 const token='x'.repeat(40);const registry={};
 const service={snapshot:()=>({scope:'pilot-only'}),start:(kind)=>({id:'fixed-id',kind,state:'running'})};
 const server=createDashboard({registry,repository:base.repository,token,expiresAt:Date.now()+60000,assurance:service});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin='http://127.0.0.1:'+server.address().port;
 const send=body=>fetch(origin+'/api/assurance',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
 a.equal((await fetch(origin+'/api/assurance')).status,401);
 a.equal((await send({kind:'review',confirm:'run-approved-profile',revision:'other'})).status,400);
 const res=await send({kind:'review',confirm:'run-approved-profile'});a.equal(res.status,202);a.equal((await res.json()).id,'fixed-id');
 const html=await (await fetch(origin)).text();a.match(html,/id="assurance-review"/);
});
test('frontend profile routes only configured framework and exposes only accepted artifact',async t=>{
 const called=[];
 const service=openAssurance({repositoryPath:'.',databasePath:':memory:',frontendProfiles:['react'],frontend:async profile=>{
  called.push(profile); return {agent:'frontend',profile,status:'pass',patch:'export function StatusBadge() {}'};
 }});
 t.after(()=>service.close());
 a.equal(service.start('coding','flutter').error,'frontend-unconfigured');
 a.equal(service.start('review','react').error,'frontend-unconfigured');
 const job=service.start('coding','react');a.equal(job.profile,'react');
 await service.waitForIdle();
 a.deepEqual(called,['react']);
 a.equal(service.snapshot().jobs[0].result.patch,undefined);
 a.equal(service.snapshot().jobs[0].result.artifactAvailable,true);
 a.equal(service.artifact(job.id).filename,'StatusBadge.tsx');
});
