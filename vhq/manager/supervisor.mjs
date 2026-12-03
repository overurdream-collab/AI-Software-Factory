import {createHash} from 'node:crypto';
import {createWorkIntent} from '../operations/intent.mjs';
import {scanManagerArtifacts} from '../assurance/security-agent.mjs';
import {selectManagerProfile} from './profiles.mjs';

const sha=s=>createHash('sha256').update(s).digest('hex');
const time=()=>new Date().toISOString();
const parse=s=>s?JSON.parse(s):null;
const stableProfile=p=>sha(JSON.stringify({id:p.id,version:p.version,required:p.required,tasks:p.tasks}));
const digest64=/^[0-9a-f]{64}$/;
const gitSha=/^[0-9a-f]{40}$/;
export function stableChildId(parent,step){
 const x=sha(parent+'\0'+step).slice(0,32);
 return x.slice(0,8)+'-'+x.slice(8,12)+'-4'+x.slice(13,16)+'-8'+x.slice(17,20)+'-'+x.slice(20);
}
const proofFields={
  build:{filename:'factory-candidate.patch',suite:'factory-independent-7',tests:7},
  react:{filename:'StatusBadge.tsx',suite:'react-tsc-render-v1',tests:4},
  flutter:{filename:'status_badge.dart',suite:'flutter-analyze-widgets-v1',tests:4}
};
export function verifyWorkerArtifact({order,job,artifact,task,contract}){
 if(!order||!job||!artifact||order.task!==task||order.state!=='completed'||order.jobId!==job.id||
    job.state!=='complete'||job.kind!==contract.kind||(job.profile??null)!==(contract.profile??null)||job.result?.status!=='pass'||
    typeof artifact.contents!=='string'||Buffer.byteLength(artifact.contents)>16384)return null;
 const sha256=sha(artifact.contents),r=job.result,kind=contract.profile??'build',expected=proofFields[kind];
 if(!expected||artifact.filename!==expected.filename)return null;
 if(kind==='build'){
  if(r.agent!=='coding'||r.runtime!=='docker'||r.testsPassed!==expected.tests||!gitSha.test(r.revision??'')||r.independentAccepted!==true||
    !gitSha.test(r.candidateTree??'')||!digest64.test(r.artifactSha256??'')||r.patchSha256!==sha256||r.published!==false)return null;
  const f=r.acceptance,t=f?.tests;
  if(f?.kind!=='acceptance'||f.passed!==true||f.verifierId!=='app-independent-F'||f.runtime!=='docker'||
     f.repository!=='overurdream-collab/AI-Software-Factory'||f.baseCommit!==r.revision||f.candidateTree!==r.candidateTree||
     f.patchSha256!==r.patchSha256||f.taskId!==r.taskId||t?.total!==7||t.passed!==7||t.failed!==0||t.skipped!==0||t.todo!==0)return null;
  const browser=r.browserAcceptance,bt=browser?.tests;
  if(browser?.version!==1||browser.passed!==true||browser.verifierId!=='app-browser-F'||browser.testedTree!==r.candidateTree||
     browser.patchSha256!==r.patchSha256||bt?.total!==4||bt.passed!==4||bt.failed!==0||bt.skipped!==0)return null;
  return {workerJobId:job.id,orderId:order.id,filename:artifact.filename,sha256,suite:expected.suite,tests:expected.tests,worker:'B',independent:'F',candidateTree:r.candidateTree,baseRevision:r.revision,method:'local-download',checkpointPath:r.checkpointPath,intentDigest:r.intentDigest??null,independentAccepted:r.independentAccepted,browserAcceptance:r.browserAcceptance,evidence:{checkpointPath:r.checkpointPath,artifactSha256:r.artifactSha256,candidateTree:r.candidateTree,baseCommit:r.baseCommit,taskId:r.taskId,independentAccepted:true,browserAcceptance:r.browserAcceptance,intentDigest:r.intentDigest},acceptance:r.acceptance,artifactSha256:r.artifactSha256,taskId:r.taskId,baseCommit:r.baseCommit};
 }
 const e=r.evidence;
 if(r.agent!=='frontend'||r.profile!==kind||e?.status!=='pass'||e.profile!==kind||e.plan!==expected.suite||
    e.runtime!=='docker-offline'||e.tests!==expected.tests||e.sourceDigest!==sha256||!/^sha256:[0-9a-f]{64}$/.test(e.imageId??''))return null;
 return {workerJobId:job.id,orderId:order.id,filename:artifact.filename,sha256,suite:expected.suite,tests:expected.tests,worker:'G',independent:'F',imageId:e.imageId,method:'local-download'};
}
export function createSupervisor({db,orders,assurance,autoTick=true,lookup=selectManagerProfile,now=Date.now,maxMs=40*60*1000,delivery=null}){
 db.exec(`CREATE TABLE IF NOT EXISTS manager_runs(
  order_id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, scope_digest TEXT NOT NULL, started_ms INTEGER NOT NULL, receipt TEXT
 );
 CREATE TABLE IF NOT EXISTS manager_steps(
  order_id TEXT NOT NULL, step_id TEXT NOT NULL, task TEXT NOT NULL, role TEXT NOT NULL, after_ids TEXT NOT NULL,
  state TEXT NOT NULL, child_id TEXT NOT NULL UNIQUE, proof TEXT, reason TEXT,
  PRIMARY KEY(order_id,step_id)
 );
 CREATE TABLE IF NOT EXISTS manager_events(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL, step_id TEXT, state TEXT NOT NULL, at TEXT NOT NULL, reason TEXT
 );`);
 const select=db.prepare('SELECT * FROM manager_steps WHERE order_id=? ORDER BY rowid');
 const audit=db.prepare('INSERT INTO manager_events(order_id,step_id,state,at,reason) VALUES (?,?,?,?,?)');
 const events=db.prepare('SELECT step_id AS stepId,state,at,reason FROM manager_events WHERE order_id=? ORDER BY seq DESC LIMIT 50');
 const run=db.prepare('SELECT * FROM manager_runs WHERE order_id=?');
 let timer,closed=false,busy=false;
 const deliveries=new Set();
 const tx=f=>{db.exec('BEGIN IMMEDIATE');try{const x=f();db.exec('COMMIT');return x;}catch(e){db.exec('ROLLBACK');throw e;}};
 const active=db.prepare("SELECT r.* FROM manager_runs r JOIN manager_orders o ON o.id=r.order_id WHERE o.state='supervising' ORDER BY o.rowid LIMIT 4");
 const auditEvent=(id,step,state,reason=null)=>audit.run(id,step,state,time(),reason);
 function transition(row,state,{proof=null,reason=null}={}){
  const x=db.prepare('UPDATE manager_steps SET state=?,proof=?,reason=? WHERE order_id=? AND step_id=? AND state=?')
   .run(state,proof?JSON.stringify(proof):null,reason,row.order_id,row.step_id,row.state);
  if(x.changes!==1)throw Error('manager-step-transition-lost');
  auditEvent(row.order_id,row.step_id,state,reason);
 }
 function finish(row,state,reason=null,receipt=null){
  const x=db.prepare("UPDATE manager_orders SET state=?,finished_at=?,reason=? WHERE id=? AND state='supervising'").run(state,time(),reason,row.order_id);
  if(x.changes!==1)return;
  if(receipt)db.prepare('UPDATE manager_runs SET receipt=? WHERE order_id=?').run(JSON.stringify(receipt),row.order_id);
  auditEvent(row.order_id,null,state,reason);
 }
 function begin(id,profile,plan,admitted){
  tx(()=>{
   db.prepare('INSERT INTO manager_runs(order_id,profile_id,scope_digest,started_ms) VALUES (?,?,?,?)').run(id,profile.id,stableProfile(profile),now());
   const add=db.prepare("INSERT INTO manager_steps(order_id,step_id,task,role,after_ids,state,child_id) VALUES (?,?,?,?,?,'pending',?)");
   for(const j of admitted.jobs){
    add.run(id,j.id,j.task,j.role,JSON.stringify(j.after),stableChildId(id,j.id));
    auditEvent(id,j.id,'pending');
   }
   const x=db.prepare("UPDATE manager_orders SET state='supervising',plan=?,reason=NULL WHERE id=? AND state='planning'").run(JSON.stringify(plan),id);
   if(x.changes!==1)throw Error('manager-order-transition-lost');
   auditEvent(id,null,'supervising');
  });
 }
 function byStep(all,step){return all.find(r=>r.step_id===step);}
 function antecedentWorkers(all,row,profile,seen=new Set()){
  const found=new Map();
  for(const dep of parse(row.after_ids)??[]){
   if(seen.has(dep))continue;seen.add(dep);
   const d=byStep(all,dep);
   if(!d)continue;
   if(profile.tasks[d.task]?.kind==='coding')found.set(d.step_id,d);
   for(const item of antecedentWorkers(all,d,profile,seen))found.set(item.step_id,item);
  }
  return [...found.values()];
 }
 function intentFor(row,profile){
  const parent=db.prepare('SELECT brief,plan FROM manager_orders WHERE id=?').get(row.order_id);
  const job=parse(parent?.plan)?.jobs?.find(j=>j.id===row.step_id);
  if(!parent||!job)throw Error('manager-intent-missing');
  return createWorkIntent({parentOrderId:row.order_id,profile:profile.id,task:row.task,brief:parent.brief,objective:job.objective,acceptance:job.acceptance});
 }
 function check(row,profile){
  const contract=profile.tasks[row.task];
  if(contract?.kind!=='coding')return null;
  const order=orders.get(row.child_id);
  if(!order?.jobId)return null;
  const job=assurance.getJob(order.jobId),artifact=assurance.artifact(order.jobId);
  const proof=verifyWorkerArtifact({order,job,artifact,task:row.task,contract});
  if(contract.profile===null&&proof&&proof.intentDigest!==intentFor(row,profile).digest)return null;
  return proof;
 }
 function advance(r){
  const profile=lookup(r.profile_id);
  if(!profile||stableProfile(profile)!==r.scope_digest)return tx(()=>finish(r,'blocked','profile-changed'));
  if(now()-r.started_ms>maxMs)return tx(()=>finish(r,'blocked','supervision-deadline'));
  const rows=select.all(r.order_id);
  if(rows.some(x=>x.state==='failed'||x.state==='blocked')){
   const bad=rows.find(x=>x.state==='failed'||x.state==='blocked');return tx(()=>finish(r,bad.state,'worker-or-proof-'+bad.state));
  }
  if(rows.length&&rows.every(x=>x.state==='passed')){
   const handoff=rows.find(x=>profile.tasks[x.task]?.kind==='handoff');
   if(!handoff||!parse(handoff.proof))return tx(()=>finish(r,'blocked','handoff-proof-missing'));
   return tx(()=>finish(r,'completed',null,parse(handoff.proof)));
  }
  for(const row of rows){
   const contract=profile.tasks[row.task];
   if(!contract||row.role!==contract.role)return tx(()=>{transition(row,'blocked',{reason:'unauthorized-step'});finish(r,'blocked','unauthorized-step');});
   if(row.state==='delivery-running'){
    // No replay after a process restart: remote delivery must first reconcile its own durable checkpoint.
    if(!deliveries.has(row.child_id))return tx(()=>transition(row,'blocked',{reason:'delivery-reconcile-required'}));
    continue;
   }
   if(row.state==='waiting'){
    const work=orders.get(row.child_id);
    if(!work||work.task!==row.task)return tx(()=>transition(row,'blocked',{reason:'work-order-missing-or-mismatched'}));
    if(work.state==='blocked'||work.state==='failed')return tx(()=>transition(row,work.state,{reason:'specialist-'+work.state}));
    if(work.state==='completed'){const proof=check(row,profile);return tx(()=>transition(row,proof?'passed':'blocked',{proof,reason:proof?null:'missing-independent-evidence'}));}
    continue;
   }
   if(row.state==='intent'){
    // After a crash submit uses the exact same stable ID, never a fresh attempt.
    const submitted=orders.submit(row.child_id,row.task,intentFor(row,profile));
    if(submitted?.error==='capacity')return;
    if(submitted?.error||submitted?.order?.id!==row.child_id||submitted?.order?.task!==row.task)return tx(()=>transition(row,'blocked',{reason:'work-order-rejected'}));
    return tx(()=>transition(row,'waiting'));
   }
   if(row.state!=='pending')continue;
   if(!(parse(row.after_ids)??[]).every(id=>byStep(rows,id)?.state==='passed'))continue;
   if(contract.kind==='coding')return tx(()=>transition(row,'intent'));
   const ancestors=antecedentWorkers(rows,row,profile);
   const proofs=ancestors.map(x=>check(x,profile));
   if(!ancestors.length||proofs.some((x,i)=>!x||JSON.stringify(x)!==ancestors[i].proof))return tx(()=>transition(row,'blocked',{reason:'artifact-attestation-changed'}));
   if(contract.kind==='security'){
    const objects=proofs.map(x=>({...x,contents:assurance.artifact(x.workerJobId)?.contents}));
    const result=scanManagerArtifacts(objects);
    return tx(()=>transition(row,result.status==='pass'?'passed':result.status==='fail'?'failed':'blocked',{proof:result,reason:result.status==='pass'?null:'static-defense-not-passed'}));
   }
   if(contract.kind==='proof'){
    const sec=parse(rows.find(x=>profile.tasks[x.task]?.kind==='security')?.proof);
    if(sec?.status!=='pass'||sec.targets?.length!==proofs.length||
       proofs.some(x=>!sec.targets.some(y=>y.workerJobId===x.workerJobId&&y.sha256===x.sha256)))
     return tx(()=>transition(row,'blocked',{reason:'static-defense-evidence-missing'}));
    return tx(()=>transition(row,'passed',{proof:{method:'independent-artifact-review',artifacts:proofs}}));
   }
   if(contract.kind==='handoff'){
    const gate=rows.find(x=>profile.tasks[x.task]?.kind==='proof');
    const verified=parse(gate?.proof);
    if(!verified||verified.method!=='independent-artifact-review'||verified.artifacts?.length!==proofs.length||
       proofs.some(x=>!verified.artifacts.some(y=>y.workerJobId===x.workerJobId&&y.sha256===x.sha256)))
      return tx(()=>transition(row,'blocked',{reason:'independent-handoff-gate-missing'}));
    if(row.task==='handoff-github'){
     const receipt={orderId:r.order_id,profile:r.profile_id,method:'github-pull-request',artifacts:proofs,merged:false,published:false};
     if(typeof delivery!=='function')return tx(()=>{transition(row,'blocked',{proof:{...receipt,status:'accepted-awaiting-delivery'},reason:'accepted-awaiting-delivery'});finish(r,'blocked','accepted-awaiting-delivery',{...receipt,status:'accepted-awaiting-delivery'});});
     tx(()=>transition(row,'delivery-running'));
     deliveries.add(row.child_id);
     Promise.resolve().then(()=>delivery({orderId:r.order_id,artifacts:proofs})).then(result=>{
      if(closed)return;
      const live=select.all(r.order_id).find(s=>s.step_id===row.step_id);
      if(live?.state!=='delivery-running')return;
      const target=proofs[0],d=result?.delivery;
      const same=proofs.length===1&&result?.orderId===r.order_id&&result.repository==='overurdream-collab/AI-Software-Factory'&&
       result.baseCommit===target.baseCommit&&result.candidateTree===target.candidateTree&&result.artifactSha256===target.artifactSha256&&result.independentAccepted===true&&result.merged===false;
      if(result?.status==='delivered'){
       if(!same||result.published!==true||d?.state!=='delivered'||!gitSha.test(d.commitSha??'')||d.checkedCommit!==d.commitSha||
          !Number.isSafeInteger(d.prNumber)||d.prNumber<1||d.prUrl!=='https://github.com/overurdream-collab/AI-Software-Factory/pull/'+d.prNumber)
        return tx(()=>transition(live,'blocked',{reason:'delivery-proof-mismatch'}));
       return tx(()=>transition(live,'passed',{proof:{...receipt,...result}}));
      }
      if(!same||result?.status!=='accepted-awaiting-delivery')return tx(()=>transition(live,'blocked',{reason:'delivery-proof-mismatch'}));
      tx(()=>{transition(live,'blocked',{proof:{...receipt,...result,status:'accepted-awaiting-delivery'},reason:'accepted-awaiting-delivery'});finish(r,'blocked','accepted-awaiting-delivery',{...receipt,...result,status:'accepted-awaiting-delivery'});});
     },()=>{if(!closed){const live=select.all(r.order_id).find(s=>s.step_id===row.step_id);if(live?.state==='delivery-running')tx(()=>transition(live,'blocked',{reason:'delivery-reconcile-required'}));}}).finally(()=>deliveries.delete(row.child_id));
     return;
    }
    return tx(()=>transition(row,'passed',{proof:{orderId:r.order_id,profile:r.profile_id,method:'local-download',artifacts:proofs,security:'static-supported-patterns-only',merged:false,published:false}}));
   }
   return tx(()=>transition(row,'blocked',{reason:'unsupported-worker-kind'}));
  }
 }
 function tick(){
  if(closed||busy)return;busy=true;
  try{for(const r of active.all())advance(r);}finally{busy=false;}
 }
 if(autoTick){timer=setInterval(()=>{try{tick();}catch{/* retry read-only observation at next tick; stable intent is durable */}},950);timer.unref();}
 function view(id){const r=run.get(id);return !r?null:{profile:r.profile_id,receipt:parse(r.receipt),steps:select.all(id).map(x=>({id:x.step_id,task:x.task,role:x.role,after:parse(x.after_ids),state:x.state,orderId:x.child_id,reason:x.reason,proof:parse(x.proof)})),events:events.all(id).reverse()};}
 function reconcileDelivery(id){
  const manager=db.prepare('SELECT state FROM manager_orders WHERE id=?').get(id),r=run.get(id);
  if(!r||manager?.state!=='blocked'||typeof delivery!=='function')return {error:'delivery-reconcile-unavailable'};
  const row=select.all(id).find(s=>s.task==='handoff-github'&&s.state==='blocked'&&['accepted-awaiting-delivery','delivery-reconcile-required'].includes(s.reason));
  if(!row||select.all(id).some(s=>s.step_id!==row.step_id&&s.state!=='passed'))return {error:'delivery-reconcile-unavailable'};
  tx(()=>{transition(row,'pending');db.prepare("UPDATE manager_orders SET state='supervising',reason=NULL,finished_at=NULL WHERE id=? AND state='blocked'").run(id);db.prepare('UPDATE manager_runs SET receipt=NULL,started_ms=? WHERE order_id=?').run(now(),id);auditEvent(id,row.step_id,'delivery-reconcile-requested');});
  return {reconciling:true};
 }
 return {begin,tick,view,reconcileDelivery,close(){closed=true;clearInterval(timer);}};
}
