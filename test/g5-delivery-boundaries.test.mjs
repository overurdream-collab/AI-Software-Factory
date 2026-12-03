import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as fs from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {enqueueSpec,getDelivery} from '../src/attempt-store.mjs';
import {claim,submit} from '../src/leases.mjs';
import {reserveReview,finishReview} from '../src/review-lease.mjs';
import {deliver,deliverDurable,deliveryKey} from '../src/github-delivery.mjs';

// Deliberately synthetic remote, with independently durable, create-only effects.
// A real process kill can lose its response without losing the simulated effect.
// This does not represent a new live GitHub probe or a real generated repair.
function syntheticRemote(root,hook=async()=>{}){
 const read=name=>JSON.parse(fs.readFileSync(join(root,name),'utf8'));
 const config=read('config.json');
 const optional=name=>fs.existsSync(join(root,name))?read(name):null;
 const journal=event=>fs.appendFileSync(join(root,'journal.jsonl'),JSON.stringify(event)+'\n',{flush:true});
 const create=(name,value,event)=>{
  fs.writeFileSync(join(root,name),JSON.stringify(value),{flag:'wx',flush:true});
  journal({event,at:Date.now()});
 };
 return {
  async ref(repository,branch){return branch==='main'?config.base:optional('branch.json')?.head??null;},
  async commit(){return {tree:config.tree,parent:config.base};},
  async push(request,candidate){
   create('branch.json',{head:candidate.sha},'branch-created');
   await hook('after-push-before-pr');
  },
  async findPRs(){const pr=optional('pr.json');return pr?[pr]:[];},
  async createPR(request){
   create('pr.json',{state:'open',head:config.sha,base:config.base,headBranch:request.branch,
    baseBranch:'main',repository:request.repository,number:1,url:'https://example.invalid/g5-synthetic/1'},'pr-created');
   await hook('after-pr-side-effect-before-response');
  },
  async checks(){
   if(!optional('check.json'))create('check.json',{name:'test',sha:config.sha,id:101,conclusion:'success'},'check-published');
   await hook('after-check-publication-before-response');
   return [read('check.json')];
  }
 };
}

async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'g5-delivery-boundaries-'));
 const db=join(root,'state.sqlite'),remoteRoot=join(root,'synthetic-remote');fs.mkdirSync(remoteRoot);
 const base='a'.repeat(40),tree='b'.repeat(40),sha='c'.repeat(40),repository='owner/repo';
 const spec={version:1,id:'g5-boundary',role:'dev',goal:'Known synthetic delivery boundary control',deps:[],
  repository,baseCommit:base,allowedPaths:['index.js'],testPlanId:'synthetic-control',
  limits:{maxAttempts:2,maxReviewAttempts:3,deadlineMs:20000,maxPatchBytes:100}};
 const store=new SQLiteStore(db);
 await store.transact(s=>enqueueSpec(s,spec));
 const t=await store.transact(s=>claim(s,'dev','synthetic-B',Date.now(),10000));
 const patch='known synthetic control patch';
 const artifact={version:2,kind:'repository-patch',taskId:spec.id,attemptId:t.attemptId,repository,
  baseCommit:base,patch,patchSha256:createHash('sha256').update(patch).digest('hex'),candidateTree:tree,changedPaths:['index.js']};
 await store.transact(s=>submit(s,t.id,t.token,JSON.stringify(artifact),Date.now()));
 const review=await store.transact(s=>reserveReview(s,'dev','synthetic-F',Date.now(),10000));
 const evidence={...artifact,version:1,kind:'acceptance',verifierId:'synthetic-F',
  commands:[{status:'passed',exitCode:0}],tests:{passed:1,failed:0,skipped:0}};
 await store.transact(s=>finishReview(s,t.id,review.reviewToken,Date.now(),true,JSON.stringify(evidence),2));
 fs.writeFileSync(join(remoteRoot,'config.json'),JSON.stringify({base,tree,sha}),{flush:true});
 const candidate={tree,sha,parent:base};
 const args={store,taskId:t.id,owner:'replacement-C',ttlMs:10000,allowlist:[repository],approvedVerifierIds:['synthetic-F'],
  remote:syntheticRemote(remoteRoot),prepare:async()=>candidate,baseBranch:'main',requiredChecks:['test']};
 return {root,db,store,remoteRoot,spec,artifact,candidate,args,key:deliveryKey(spec),
  journal:()=>fs.readFileSync(join(remoteRoot,'journal.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)};
}

function deliveryChild(f,boundary){
 const source=`
  import * as fs from 'node:fs';
  import {join} from 'node:path';
  import {SQLiteStore} from ${JSON.stringify(new URL('../src/sqlite-store.mjs',import.meta.url).href)};
  import {deliverDurable} from ${JSON.stringify(new URL('../src/github-delivery.mjs',import.meta.url).href)};
  const [db,root,boundary]=process.argv.slice(1);
  const hold=async point=>{
   if(point!==boundary)return;
   process.send({kind:'boundary',point});
   const timer=setInterval(()=>{},1000);
   await new Promise(resolve=>process.once('message',()=>resolve()));
   clearInterval(timer);
  };
  const remote=(${syntheticRemote.toString()})(root,hold);
  const store=new SQLiteStore(db);
  try{
   const result=await deliverDurable({store,taskId:'g5-boundary',owner:'original-C',ttlMs:1000,
    allowlist:['owner/repo'],approvedVerifierIds:['synthetic-F'],remote,
    prepare:async()=>(${JSON.stringify(f.candidate)}),baseBranch:'main',requiredChecks:['test']});
   await hold('after-durable-finish');
   process.send({kind:'done',result});
  }catch(error){process.send({kind:'done',error:error.message});}
  finally{store.close();if(process.connected)process.disconnect();}
 `;
 const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const child=spawn(process.execPath,['--input-type=module','-e',source,f.db,f.remoteRoot,boundary],{env,stdio:['ignore','ignore','inherit','ipc']});
 const messages=[],waiters=[];
 child.on('message',message=>{
  const i=waiters.findIndex(w=>w.kind===message.kind);
  if(i<0)messages.push(message);else waiters.splice(i,1)[0].resolve(message);
 });
 const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
 return {child,exited,wait:async kind=>{
  const i=messages.findIndex(m=>m.kind===kind);if(i>=0)return messages.splice(i,1)[0];
  let timer;
  try{return await Promise.race([
   new Promise((resolve,reject)=>{waiters.push({kind,resolve});timer=setTimeout(()=>reject(Error('synthetic boundary timed out: '+kind)),8000);}),
   exited.then(()=>{throw Error('delivery exited before boundary: '+kind);})
  ]);}finally{clearTimeout(timer);}
 }};
}

async function closeChild(w){
 if(w&&w.child.exitCode===null&&w.child.signalCode===null){w.child.kill('SIGKILL');await w.exited;}
}
async function expire(record){await delay(Math.max(0,record.expiresAt-Date.now()+25));}
function assertOneEffectEach(f){
 const rows=f.journal();
 for(const event of ['branch-created','pr-created','check-published'])assert.equal(rows.filter(r=>r.event===event).length,1,event);
}

for(const boundary of ['after-push-before-pr','after-pr-side-effect-before-response','after-check-publication-before-response','after-durable-finish']){
 test('real SIGKILL and SQLite reopen at '+boundary+' reconciles durable synthetic effects',
  {timeout:20000,skip:process.platform==='win32'},async()=>{
  const f=await fixture();let w,store=f.store;
  try{
   w=deliveryChild(f,boundary);await w.wait('boundary');
   const before=await store.transact(s=>getDelivery(s,f.key));
   assert.equal(before.state,boundary==='after-durable-finish'?'delivered':'delivering');
   if(boundary==='after-push-before-pr')assert.equal(fs.existsSync(join(f.remoteRoot,'pr.json')),false);
   assert.ok(w.child.kill('SIGKILL'));assert.equal((await w.exited).signal,'SIGKILL');
   store.close();store=new SQLiteStore(f.db);
   if(before.state==='delivering')await expire(before);
   const done=await deliverDurable({...f.args,store,prepare:async()=>{throw Error('existing branch must be reused');}});
   assert.equal(done.state,'delivered');assert.equal(done.checkedCommit,f.candidate.sha);assert.equal(done.prNumber,1);
   assert.deepEqual(await deliverDurable({...f.args,store}),done);
   assertOneEffectEach(f);
   store.close();store=new SQLiteStore(f.db);
   assert.equal((await store.transact(s=>getDelivery(s,f.key))).checkedCommit,f.candidate.sha);
   console.log(JSON.stringify({kind:'synthetic-remote-process-boundary',boundary,signal:'SIGKILL',reopened:true,uniqueBranch:1,uniquePR:1,uniqueCheck:1}));
  }finally{await closeChild(w);store.close();await rm(f.root,{recursive:true,force:true});}
 });
}

test('real competing delivery processes fence an expired in-flight writer after replacement delivery',
 {timeout:20000,skip:process.platform==='win32'},async()=>{
 const f=await fixture();let w;
 try{
  w=deliveryChild(f,'after-push-before-pr');await w.wait('boundary');
  const first=await f.store.transact(s=>getDelivery(s,f.key));
  const contender=await deliverDurable({...f.args,owner:'competing-C'});
  assert.equal(contender.state,'delivering');assert.equal(contender.token,first.token);
  assert.equal(fs.existsSync(join(f.remoteRoot,'pr.json')),false,'live lease must prevent a second controller from creating the PR');
  await expire(first);
  const replacement=await deliverDurable(f.args);assert.equal(replacement.state,'delivered');
  w.child.send({release:true});const stale=await w.wait('done');await w.exited;
  assert.match(stale.error,/stale delivery/);assert.equal(stale.result,undefined);
  const final=await f.store.transact(s=>getDelivery(s,f.key));
  assert.equal(final.state,'delivered');assert.equal(final.checkedCommit,replacement.checkedCommit);assert.equal(final.prNumber,1);
  assertOneEffectEach(f);
 }finally{await closeChild(w);f.store.close();await rm(f.root,{recursive:true,force:true});}
});

test('required check policy rejects missing, unfinished, failed, cancelled, ambiguous and other-head checks',async()=>{
 const f=await fixture();
 try{
  const args={spec:f.spec,artifact:f.artifact,approval:{...f.artifact,passed:true},remote:syntheticRemote(f.remoteRoot),
   prepare:async()=>f.candidate,baseBranch:'main',requiredChecks:['test'],allowlist:[f.spec.repository],assertLease:async()=>{}};
  const check={name:'test',sha:f.candidate.sha,id:101,conclusion:'success'};
  for(const checks of [[],[{...check,conclusion:null}],[{...check,conclusion:'failure'}],[{...check,conclusion:'cancelled'}],
   [{...check,sha:'d'.repeat(40)}],[{...check,name:'other'}],[check,{...check,id:102}]]){
   const result=await deliver({...args,remote:{...args.remote,checks:async()=>checks}});
   assert.equal(result.state,'pending');assert.equal(result.checkedCommit,undefined);assert.equal(result.commitSha,f.candidate.sha);
  }
  assert.equal((await deliver({...args,remote:{...args.remote,checks:async()=>[check]}})).state,'delivered');
 }finally{f.store.close();await rm(f.root,{recursive:true,force:true});}
});

test('final PR re-fetch rejects repository or branch changes even when all commit SHAs still match',async()=>{
 for(const change of [{repository:'other/repo'},{headBranch:'factory/replaced'},{baseBranch:'different-branch-same-SHA'}]){
  const f=await fixture();
  try{
   const baseRemote=syntheticRemote(f.remoteRoot);let reads=0;
   const remote={...baseRemote,findPRs:async()=>{const rows=await baseRemote.findPRs();reads++;return reads>=3?rows.map(p=>({...p,...change})):rows;}};
   await assert.rejects(deliver({spec:f.spec,artifact:f.artifact,approval:{...f.artifact,passed:true},remote,
    prepare:async()=>f.candidate,baseBranch:'main',requiredChecks:['test'],allowlist:[f.spec.repository],assertLease:async()=>{}}),/PR changed/);
  }finally{f.store.close();await rm(f.root,{recursive:true,force:true});}
 }
});
