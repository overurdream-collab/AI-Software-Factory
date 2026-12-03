const roles=new Set(['A','B','C','D','E','F','G','S']);
const id=/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const key=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const top=['objective','jobs','supervision','blockers'];
const fields=['id','role','task','objective','acceptance','after'];
const maxJobs=12;
const pass=jobs=>({ok:true,jobs});
const stop=reason=>({ok:false,reason});
const record=x=>x!==null&&typeof x==='object'&&
 (Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const shape=(x,keys)=>record(x)&&Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const matches=(x,re)=>typeof x==='string'&&re.test(x);
const txt=(x,max)=>typeof x==='string'&&x.trim().length>0&&Buffer.byteLength(x)<=max&&!x.includes('\0');
const rows=(x,max,visit)=>Array.isArray(x)&&x.length<=max&&Array.from(x).every(visit);
const unique=x=>new Set(x).size===x.length;

function readProfile(profile){
 if(!record(profile)||!matches(profile.id,key)||!record(profile.tasks))return null;
 const keys=Reflect.ownKeys(profile.tasks);
 if(keys.length===0||keys.length>64||!keys.every(k=>matches(k,key)))return null;
 const allowed=new Set(keys);
 const list=x=>rows(x,maxJobs,k=>allowed.has(k))&&unique(x);
 const required=profile.required===undefined?[]:profile.required;
 if(!list(required))return null;
 const tasks=new Map();
 for(const k of keys){
  const t=profile.tasks[k];
  const before=t?.requiredBefore===undefined?[]:t.requiredBefore;
  if(!record(t)||!roles.has(t.role)||!matches(t.kind,key)||!(t.profile===null||matches(t.profile,key))||!list(before)||before.includes(k))return null;
  tasks.set(k,{role:t.role,profile:t.profile,before:[...before]});
 }
 return {tasks,required:[...required]};
}

// The caller supplies an operator-owned profile, not one parsed from the brief
// or the model output. Accepted descriptive text is for supervision/display only.
export function admitManagerPlan(plan,profile){
 const trusted=readProfile(profile);
 if(!trusted)return stop('invalid-execution-profile');
 if(!shape(plan,top)||!txt(plan.objective,1600)||!txt(plan.supervision,2200)||
    !rows(plan.blockers,8,x=>txt(x,1200))||!Array.isArray(plan.jobs)||!plan.jobs.length||plan.jobs.length>maxJobs)
  return stop('invalid-manager-plan');
 if(plan.blockers.length)return stop('manager-plan-has-blockers');
 const graph=new Map(), byTask=new Map();
 for(const row of plan.jobs){
  if(!shape(row,fields)||!matches(row.id,id)||!matches(row.task,key)||!roles.has(row.role)||
     !txt(row.objective,1400)||!txt(row.acceptance,1600)||
     !rows(row.after,maxJobs,x=>matches(x,id))||!unique(row.after))return stop('invalid-manager-job');
  const allowed=trusted.tasks.get(row.task);
  if(!allowed)return stop('unlisted-manager-task');
  if(row.role!==allowed.role)return stop('manager-role-mismatch');
  if(graph.has(row.id)||byTask.has(row.task))return stop('duplicate-manager-job');
  const job={id:row.id,role:allowed.role,task:row.task,profile:allowed.profile,after:[...row.after],
   objective:row.objective,acceptance:row.acceptance};
  graph.set(job.id,job);
  byTask.set(job.task,job.id);
 }
 if(!trusted.required.every(task=>byTask.has(task)))return stop('required-manager-task-missing');
 if([...graph.values()].some(job=>job.after.some(parent=>!graph.has(parent))))return stop('unknown-manager-dependency');
 const active=new Set(), ancestors=new Map(), ordered=[];
 function visit(jobId){
  if(ancestors.has(jobId))return true;
  if(active.has(jobId))return false;
  active.add(jobId);
  const job=graph.get(jobId), seen=new Set();
  for(const parent of job.after){
   if(!visit(parent))return false;
   seen.add(parent);
   for(const upstream of ancestors.get(parent))seen.add(upstream);
  }
  active.delete(jobId);
  ancestors.set(jobId,seen);
  ordered.push(job);
  return true;
 }
 if(![...graph.keys()].every(visit))return stop('cyclic-manager-plan');
 for(const job of ordered)
  if(trusted.tasks.get(job.task).before.some(task=>!byTask.has(task)||!ancestors.get(job.id).has(byTask.get(task))))
   return stop('required-manager-dependency-missing');
 return pass(ordered);
}
