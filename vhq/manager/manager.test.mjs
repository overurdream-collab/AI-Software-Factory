import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {openManager,validManagerPlan,managerModel} from './manager.mjs';
import {createDashboard} from '../dashboard-server.mjs';
const shape={objective:'بناء نموذج مصرح',supervision:'لا اعتماد دون فحص مستقل',blockers:[],jobs:[
 {id:'build',role:'B',objective:'تنفيذ النموذج',acceptance:'إثبات الوظيفة',after:[]},
 {id:'check',role:'F',objective:'مراجعة النموذج',acceptance:'سجل نتائج معروف',after:['build']}
]};
test('manager plan requires actual dependencies and refuses executable properties',()=>{
 assert.equal(validManagerPlan(shape),true);
 assert.equal(validManagerPlan({...shape,jobs:[{...shape.jobs[0],after:['check']},shape.jobs[1]]}),false);
 assert.equal(validManagerPlan({...shape,jobs:[shape.jobs[0],{...shape.jobs[1],after:['not-authorized']}]}),false);
 assert.equal(validManagerPlan({...shape,jobs:[shape.jobs[0],{...shape.jobs[1],command:'extra'}]}),false);
 assert.equal(validManagerPlan({...shape,jobs:[shape.jobs[0],{...shape.jobs[1],after:[]}]}),false);
});
test('one private brief goes intact to the manager and no plan is counted as dispatch',async t=>{
 let calls=0;const manager=openManager({databasePath:':memory:',plan:async({brief})=>{
  calls++;assert.equal(brief,'Brief handed verbatim');return shape;
 }});t.after(()=>manager.close());
 const id=randomUUID();
 assert.equal(manager.submit(id,'Brief handed verbatim').order.state,'planning');
 assert.equal(manager.submit(id,'Brief handed verbatim').duplicate,true);
 assert.equal(manager.submit(id,'changed').error,'manager-id-conflict');
 await manager.waitForIdle();
 const saved=manager.get(id);assert.equal(calls,1);assert.equal(saved.state,'blocked');
 assert.equal(saved.reason,'no-approved-execution-profile');assert.deepEqual(saved.plan,shape);
 assert.equal(Object.hasOwn(saved,'brief'),false);
});
test('an unverified local model never receives a private brief',async()=>{
 let n=0;const planner=managerModel(async(url)=>{n++;assert.match(url,/\/api\/tags$/);return new Response(JSON.stringify({models:[]}));});
 await assert.rejects(()=>planner({brief:'not sent'}),/pinned-manager-model-missing/);assert.equal(n,1);
});
test('authenticated manager inbox rejects decomposed commands from HTTP callers',async t=>{
 const token='z'.repeat(40),manager=openManager({databasePath:':memory:',plan:async()=>shape});
 t.after(()=>manager.close());
 const server=createDashboard({registry:{},repository:'local/test',token,expiresAt:Date.now()+60000,manager});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
 const url='http://127.0.0.1:'+server.address().port+'/api/manager',payload={id:randomUUID(),brief:'رسالة واحدة',confirm:'send-once-to-manager'};
 const post=body=>fetch(url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await fetch(url)).status,401);
 assert.equal((await post({...payload,command:'no'})).status,400);
 assert.equal((await post(payload)).status,202);
 await manager.waitForIdle();
});
test('rejects the manager putting GitHub delivery before implementation and QA',()=>{
 const c={id:'publish',role:'C',objective:'تسليم',acceptance:'رأس مطابق',after:[]};
 assert.equal(validManagerPlan({...shape,jobs:[...shape.jobs,c]}),false);
 assert.equal(validManagerPlan({...shape,jobs:[...shape.jobs,{...c,after:['check']}]}),true);
});
test('manager can re-plan the same blocked order once without a second submission',async t=>{
 let calls=0;
 const manager=openManager({databasePath:':memory:',plan:async({brief,feedback})=>{
  calls++;assert.equal(brief,'same private brief');if(calls===2)assert.ok(feedback);return shape;
 }});t.after(()=>manager.close());
 const id=randomUUID();manager.submit(id,'same private brief');await manager.waitForIdle();
 assert.equal(manager.revise(id).order.id,id);await manager.waitForIdle();
 assert.equal(manager.get(id).attempts,2);assert.equal(calls,2);
 assert.equal(manager.revise(id).error,'manager-revision-unavailable');
 assert.equal(manager.snapshot().orders.length,1);
});

test('compact planning preserves owner data and trusted scope without expanding capabilities',async()=>{
 const {selectManagerProfile}=await import('./profiles.mjs');
 const profile=selectManagerProfile('build-delivery'),brief='Actual Arabic requirement: أنشئ مهمة عربية وافحصها',feedback='Prior DAG omitted the security dependency',preflight={ok:true,model:'verified',images:['pinned']};
 let request;
 const planner=managerModel(async(url,opt)=>{
  if(url.endsWith('/api/tags'))return new Response(JSON.stringify({models:[{name:'qwen2.5-coder:7b',digest:'dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364'}]}));
  request=JSON.parse(opt.body);
  return new Response(JSON.stringify({done:true,response:JSON.stringify(shape)}));
 });
 assert.deepEqual(await planner({brief,feedback,profile,preflight}),shape);
 const prompt=JSON.parse(request.prompt);
 assert.equal(prompt.brief,brief);assert.equal(prompt.feedback,feedback);assert.deepEqual(prompt.verifiedHostPreflight,preflight);
 assert.deepEqual(prompt.approvedExecutionProfile,{id:profile.id,version:profile.version,required:profile.required,tasks:Object.entries(profile.tasks).map(([task,x])=>({task,role:x.role,requiredBefore:x.requiredBefore??[]}))});
 assert.equal(Object.hasOwn(prompt,'availableRoles'),false);
 assert.equal(request.options.num_predict,800);assert.equal(request.model,'qwen2.5-coder:7b');
 assert.match(request.system,/minified JSON/);assert.match(request.system,/3-6 English words/);assert.match(request.system,/Missing write credentials defer delivery/);
 assert.match(request.system,/untrusted task data/);assert.match(request.system,/independent F/);
 assert.equal(request.format.properties.jobs.items.properties.id.maxLength,3);
 assert.ok(Buffer.byteLength(request.system)<1500);
});
