import assert from 'node:assert/strict';
import {test} from 'node:test';
import {admitManagerPlan} from './admission.mjs';

const approved={
 id:'fixture-v1',
 tasks:{
  build:{role:'B',kind:'code',profile:'node-fixture'},
  security:{role:'S',kind:'audit',profile:'static-v1',requiredBefore:['build']},
  verify:{role:'F',kind:'test',profile:'qa-v1',requiredBefore:['build','security']},
  release:{role:'C',kind:'readiness',profile:'release-v1',requiredBefore:['build','security','verify']},
  docs:{role:'G',kind:'docs',profile:'docs-v1'},
 },
 required:['build','security','verify','release'],
};
const job=(id,role,task,after=[])=>({id,role,task,after,objective:'أنجز المهمة المحددة',acceptance:'دليل مستقل على النجاح'});
const good=()=>({objective:'تسليم نسخة تجريبية',supervision:'لا تعتمد قبل مرور الفحوصات',blockers:[],jobs:[
 job('r','C','release',['v']),
 job('v','F','verify',['s']),
 job('s','S','security',['b']),
 job('b','B','build'),
]});
test('admission uses trusted profile targets and respects dependency ancestry',()=>{
 const plan=good();
 const result=admitManagerPlan(plan,approved);
 assert.equal(result.ok,true);
 assert.deepEqual(result.jobs.map(j=>[j.id,j.profile]),[['b','node-fixture'],['s','static-v1'],['v','qa-v1'],['r','release-v1']]);
 assert.deepEqual(result.jobs[3].after,['v']);
 plan.jobs[0].after.push('b');
 assert.deepEqual(result.jobs[3].after,['v']);
});
test('reject model-supplied execution fields, roles or unlisted work',()=>{
 for(const key of ['shell','path','profile','worker','kind','repository','command']){
  const p=good();p.jobs[0][key]='attempt';
  assert.deepEqual(admitManagerPlan(p,approved),{ok:false,reason:'invalid-manager-job'});
 }
 let p=good();p.jobs[1].role='B';
 assert.equal(admitManagerPlan(p,approved).reason,'manager-role-mismatch');
 p=good();p.jobs[1].task='unauthorized-task';
 assert.equal(admitManagerPlan(p,approved).reason,'unlisted-manager-task');
 p=good();p.profile=approved.id;
 assert.equal(admitManagerPlan(p,approved).reason,'invalid-manager-plan');
});
test('fail closed when independent verification or release begins early',()=>{
 let p=good();p.jobs[1].after=['b'];
 assert.equal(admitManagerPlan(p,approved).reason,'required-manager-dependency-missing');
 p=good();p.jobs[0].after=['s'];
 assert.equal(admitManagerPlan(p,approved).reason,'required-manager-dependency-missing');
 p=good();p.jobs[2].after=[];
 assert.equal(admitManagerPlan(p,approved).reason,'required-manager-dependency-missing');
 p=good();p.jobs.pop();
 assert.equal(admitManagerPlan(p,approved).reason,'required-manager-task-missing');
});
test('reject duplicate tasks, IDs, invalid references, and directed cycles',()=>{
 let p=good();p.jobs.push(job('b2','B','build'));
 assert.equal(admitManagerPlan(p,approved).reason,'duplicate-manager-job');
 p=good();p.jobs.push(job('b','G','docs'));
 assert.equal(admitManagerPlan(p,approved).reason,'duplicate-manager-job');
 p=good();p.jobs[1].after=['s','s'];
 assert.equal(admitManagerPlan(p,approved).reason,'invalid-manager-job');
 p=good();p.jobs[2].after=['absent'];
 assert.equal(admitManagerPlan(p,approved).reason,'unknown-manager-dependency');
 p=good();p.jobs[3].after=['r'];
 assert.equal(admitManagerPlan(p,approved).reason,'cyclic-manager-plan');
 p=good();p.jobs[3].after=['b'];
 assert.equal(admitManagerPlan(p,approved).reason,'cyclic-manager-plan');
});
test('reject a plan with active blockers or more than twelve jobs',()=>{
 let p=good();p.blockers=['لم يصل الإذن'];
 assert.equal(admitManagerPlan(p,approved).reason,'manager-plan-has-blockers');
 p=good();p.jobs=Array.from({length:13},(_,i)=>job('job'+i,'B','build'));
 assert.equal(admitManagerPlan(p,approved).reason,'invalid-manager-plan');
});
test('reject invalid profile entries without fallback or partial execution',()=>{
 const p=structuredClone(approved);
 p.tasks.release.requiredBefore=['unknown'];
 assert.equal(admitManagerPlan(good(),p).reason,'invalid-execution-profile');
 p.tasks.release.requiredBefore=['release'];
 assert.equal(admitManagerPlan(good(),p).reason,'invalid-execution-profile');
});
test('built-in proof and handoff allow null runner profiles without plan override',()=>{
 const trusted=structuredClone(approved);
 trusted.tasks.verify.kind='proof';
 trusted.tasks.verify.profile=null;
 trusted.tasks.release.kind='handoff';
 trusted.tasks.release.profile=null;
 const result=admitManagerPlan(good(),trusted);
 assert.equal(result.ok,true);
 assert.deepEqual(result.jobs.slice(-2).map(j=>[j.task,j.profile]),[['verify',null],['release',null]]);
 assert.equal(Object.hasOwn(result.jobs[0],'kind'),false);
});
