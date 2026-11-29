import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {getDelivery} from '../src/attempt-store.mjs';
import {reserveReview,finishReview} from '../src/review-lease.mjs';
import {deliverDurable,deliveryKey,githubRemote,prepareRemotePatch} from '../src/github-delivery.mjs';
import {git} from '../src/workspace.mjs';
import {verifyP3Evidence} from './p3-independent-acceptance.mjs';

const repository='overurdream-collab/AI-Software-Factory';
const baseBranch='coord/p3-closeout-v1';
const verifier='p3-independent-F';
const checkName='Factory P3 independent acceptance';
const hash=x=>createHash('sha256').update(x).digest('hex');
const root=resolve(process.env.P3_STATE_DIR);
const evidenceFile=join(root,'evidence.json');
const db=join(root,'state.sqlite');
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const save=(name,value)=>writeFile(join(root,name),JSON.stringify(value,null,2)+'\n',{mode:0o600});
const evidence=await read(evidenceFile);
const base=(await git(resolve('.'),['rev-parse','HEAD'])).trim();
assert.equal(base,evidence.baseCommit);
assert.equal(process.env.GITHUB_REPOSITORY,repository);
assert.equal(process.env.GITHUB_REF_NAME,baseBranch);
const token=process.env.GITHUB_TOKEN;
assert.ok(token,'host delivery credential required');
await mkdir(join(root,'delivery-work'),{recursive:true});
const remote=githubRemote({token,allowlist:[repository]});
const prepare=prepareRemotePatch({remote,repositoryPath:resolve('.'),root:join(root,'delivery-work')});
const store=new SQLiteStore(db);

async function snapshot(){
 return store.transact(s=>({tasks:s.tasks.map(({id,state,attemptId,attempts})=>({id,state,attemptId,attempts})),deliveries:s.deliveries,attempts:s.attempts?.map(({token,...a})=>a)}));
}
const specFor=id=>store.transact(s=>structuredClone(s.specs[id]));
function args(id,extra={}){
 return {store,taskId:id,owner:'p3-C',ttlMs:300000,allowlist:[repository],approvedVerifierIds:[verifier],remote,prepare,baseBranch,requiredChecks:[checkName],...extra};
}
async function recordReviews(report){
 assert.equal(report.passed,true);
 assert.equal(report.results.length,2);
 for(const result of report.results){
  const e=result.evidence??result;
  await store.transact(s=>{
   const t=s.tasks.find(t=>t.id===e.taskId);
   const original=evidence.tasks.find(t=>t.id===e.taskId);
   assert.ok(t&&original);
   assert.equal(hash(t.artifact),hash(original.artifact));
   const a=JSON.parse(t.artifact);
   for(const key of ['taskId','attemptId','repository','baseCommit','patchSha256','candidateTree'])assert.equal(e[key],a[key]);
   assert.equal(e.verifierId,verifier);
   assert.equal(e.passed,true);
   if(t.state==='accepted')return;
   const reservation=reserveReview(s,'dev',verifier,Date.now(),60000,t.id,3);
   assert.ok(reservation,'independent review reservation required');
   assert.equal(finishReview(s,t.id,reservation.reviewToken,Date.now(),true,JSON.stringify(e),2),'accepted');
  });
 }
}
async function check(head,e){
 assert.equal(e.testedCommit,head);
 const r=await fetch('https://api.github.com/repos/'+repository+'/check-runs',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
  headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},
  body:JSON.stringify({name:checkName,head_sha:head,status:'completed',conclusion:e.passed?'success':'failure',
   details_url:'https://github.com/'+repository+'/actions/runs/'+process.env.GITHUB_RUN_ID,
   output:{title:'Independent tests on exact P3 PR head',summary:JSON.stringify({taskId:e.taskId,testedCommit:head,candidateTree:e.candidateTree,tests:e.tests,logs:e.logs})}})
 });
 assert.equal(r.ok,true,'GitHub check publication failed');
 const c=await r.json();assert.equal(c.head_sha,head);return c.id;
}
async function crashAfterRemotePR(id){
 const spec=await specFor(id),prior=await store.transact(s=>getDelivery(s,deliveryKey(spec)));
 if(prior?.state==='delivered')return {taskId:id,resumedDelivered:true};
 // An interrupted retry reconciles existing side effects instead of regenerating.
 if(prior?.state==='delivering'&&prior.expiresAt>Date.now())await delay(prior.expiresAt-Date.now()+50);
 const child=spawn(process.execPath,[process.argv[1],'crash-child',id],{stdio:['ignore','ignore','inherit','ipc'],env:process.env});
 let timer;
 const exited=new Promise((res,rej)=>{child.on('error',rej);child.on('exit',(code,signal)=>res({code,signal}));});
 try{
  const point=await Promise.race([
   new Promise((res,rej)=>{child.once('message',res);timer=setTimeout(()=>rej(Error('remote PR crash point timed out')),90000);}),
   exited.then(()=>{throw Error('delivery child exited before crash boundary');})
  ]);
  assert.equal(point.phase,'remote-pr-before-durable-finish');
  assert.equal(point.taskId,id);
  const lease=await store.transact(s=>getDelivery(s,deliveryKey(spec)));
  assert.equal(lease.state,'delivering');
  assert.equal(child.exitCode,null);
  assert.ok(child.kill('SIGKILL'));
  const result=await exited;assert.equal(result.signal,'SIGKILL');
  await delay(Math.max(0,lease.expiresAt-Date.now()+50));
  return {taskId:id,signal:'SIGKILL',prNumber:point.result.prNumber,commitSha:point.result.commitSha,leaseExpired:true};
 }finally{
  clearTimeout(timer);
  if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}
 }
}
try{
 if(process.argv[2]==='crash-child'){
  const id=process.argv[3];
  await deliverDurable(args(id,{ttlMs:60000,beforeFinish:async result=>{
   process.send({phase:'remote-pr-before-durable-finish',taskId:id,result});
   setInterval(()=>{},1000);await new Promise(()=>{});
  }}));
 }else{
  const report=await read(join(root,'f-acceptance','acceptance.json'));
  await recordReviews(report);
  const crashes=[],heads={},pending={};
  for(const {id} of evidence.tasks){
   crashes.push(await crashAfterRemotePR(id));
   const result=await deliverDurable(args(id));
   assert.ok(['pending','delivered'].includes(result?.state));
   heads[id]=result.commitSha;pending[id]=result;
   await git(resolve('.'),['fetch','--no-tags','origin','refs/heads/'+result.branch+':refs/heads/p3-head-'+result.commitSha]);
   assert.equal((await git(resolve('.'),['rev-parse','refs/heads/p3-head-'+result.commitSha])).trim(),result.commitSha);
  }
  await save('delivery-crashes.json',crashes);
  const headReport=await verifyP3Evidence({evidenceFile,repositoryPath:resolve('.'),outputRoot:join(root,'f-head-acceptance'),expectedBase:base,testedCommits:heads});
  assert.equal(headReport.passed,true);
  for(const result of headReport.results){const e=result.evidence??result;await check(heads[e.taskId],e);}
  const deliveries=[];
  for(const {id} of evidence.tasks){
   const result=await deliverDurable(args(id));
   assert.equal(result.state,'delivered');assert.equal(result.checkedCommit,heads[id]);
   const again=await deliverDurable(args(id));assert.equal(again.prNumber,result.prNumber);assert.equal(again.commitSha,result.commitSha);
   const livePRs=await remote.findPRs({repository,branch:result.branch,baseBranch});
   assert.equal(livePRs.length,1);assert.equal(livePRs[0].head,result.checkedCommit);
   deliveries.push({...result,replayVerified:true});
  }
  await save('delivery-result.json',{passed:true,baseCommit:base,crashes,deliveries,independentAcceptance:true,continuous24HoursVerified:false});
  console.log(JSON.stringify({phase:'p3-delivered',baseCommit:base,deliveries:deliveries.map(({prNumber,commitSha,state})=>({prNumber,commitSha,state})),liveDeliveryCrashRecovery:true}));
 }
}finally{
 await save('delivery-state-summary.json',await snapshot());
 store.close();
}
