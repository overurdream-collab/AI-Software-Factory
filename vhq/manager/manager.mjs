import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {roles} from '../operations/contracts.mjs';
import {admitManagerPlan} from './admission.mjs';
import {listManagerProfiles,selectManagerProfile} from './profiles.mjs';
import {createSupervisor} from './supervisor.mjs';

const pin={name:'qwen2.5-coder:7b',digest:'dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364'};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const jobId=/^[a-zA-Z0-9_-]{1,48}$/;
const allowedRoles=['A','B','C','D','E','F','G','S'];
const iso=()=>new Date().toISOString();
const sha=x=>createHash('sha256').update(x).digest('hex');
const txt=(x,limit)=>typeof x==='string'&&x.trim().length>0&&Buffer.byteLength(x)<=limit&&!x.includes('\0');
const shape=(o,fields)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));
// Planning output is data, not a tool command or authorization to dispatch.
export function validManagerPlan(data){
 if(!shape(data,['objective','jobs','supervision','blockers'])||!txt(data.objective,1600)||
    !txt(data.supervision,2200)||!Array.isArray(data.blockers)||data.blockers.length>8||
    !data.blockers.every(x=>txt(x,1200))||!Array.isArray(data.jobs)||data.jobs.length<2||data.jobs.length>10)return false;
 const graph=new Map();
 for(const row of data.jobs){
   if(!shape(row,['id','role','objective','acceptance','after'])||!jobId.test(row.id??'')||
      !allowedRoles.includes(row.role)||!txt(row.objective,1400)||!txt(row.acceptance,1600)||
      !Array.isArray(row.after)||row.after.length>10||!row.after.every(x=>typeof x==='string'&&jobId.test(x))||
      new Set(row.after).size!==row.after.length||graph.has(row.id))return false;
   graph.set(row.id,row);
 }
 const visiting=new Set(),seen=new Set();
 function visit(id){
  if(seen.has(id))return true;
  if(visiting.has(id)||!graph.has(id))return false;
  visiting.add(id);
  if(!graph.get(id).after.every(visit))return false;
  visiting.delete(id);seen.add(id);return true;
 }
 if(![...graph.keys()].every(visit))return false;
 const rows=[...graph.values()];
 const deps=new Map();
 const ancestry=id=>{
  if(!deps.has(id))deps.set(id,new Set(graph.get(id).after.flatMap(parent=>[parent,...ancestry(parent)])));
  return deps.get(id);
 };
 const implementations=rows.filter(x=>['B','G'].includes(x.role));
 const verifiers=rows.filter(x=>x.role==='F');
 const security=rows.filter(x=>x.role==='S');
 if(!implementations.length||!verifiers.some(x=>[...implementations,...security].every(y=>ancestry(x.id).has(y.id))))return false;
 if(rows.some(x=>x.role==='C'&&!verifiers.some(y=>ancestry(x.id).has(y.id))))return false;
 if(security.some(x=>!implementations.some(y=>ancestry(x.id).has(y.id))))return false;
 return !rows.some(x=>x.role==='A'&&[...ancestry(x.id)].some(y=>['B','G','F','C'].includes(graph.get(y).role)));
}
async function jsonLimit(r,n){
 if(!r.ok||!r.body)throw Error('provider-unavailable');
 const chunks=[];let size=0;for await(const c of r.body){size+=c.length;if(size>n)throw Error('provider-overflow');chunks.push(Buffer.from(c));}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function managerModel(fetchImpl=fetch){
 return async ({brief,feedback='',profile=null,preflight=null})=>{
  const opt={redirect:'error',signal:AbortSignal.timeout(5000)};
  const tags=await jsonLimit(await fetchImpl('http://127.0.0.1:11434/api/tags',opt),262144);
  if(!tags.models?.some(x=>x.name===pin.name&&x.digest===pin.digest))throw Error('pinned-manager-model-missing');
  const system='أنت المدير التنفيذي لمصنع البرمجيات VHQ. استلم التكليف كرسالة واحدة من المالك. أنت من يقسّمه ويختار الوكلاء ويضع شروط قبول قابلة للاختبار وتبعيات ومراجعة مستقلة. لا تدّع تنفيذ أي عمل ولا تخترع بيانات تجارية. أعد JSON فقط بهذه المفاتيح: {"objective":"هدف عربي","jobs":[{"id":"latin-id","role":"B","objective":"تكليف محدد","acceptance":"فحص مستقل واضح","after":[]}],"supervision":"كيف تراجع وتمنع اعتماد الفشل","blockers":["شرط ناقص أو قيد فعلي"]}. لا تكرر مسميات الأدوار كخطة. اربط كل مهمة بوظيفة محددة طلبها المالك، وضع لها نتيجة قبول قابلة للفحص. خانة after تعني المهمة السابقة التي لا يمكن بدء الحالية قبل انتهائها. ابدأ أعمال التنفيذ قبل المراجعة والتسليم. اجعل F بعد ملفات التنفيذ والفحص الأمني إن وجد، والتسليم C بعد F. لا ترسل أوامر تشغيل أو بيانات حساسة. كل تكليف قصير.';
  const deliveryInstruction=profile?.id==='build-delivery'?' The approved handoff creates a GitHub pull request through the trusted host, with no merge or production deployment. Missing write credentials mean accepted-awaiting-delivery after verification, not an invented planning blocker.':' Local-only delivery is the required outcome, not a blocker.';
  const instructions=profile?' You may select only the listed trusted task keys. Each job must include the exact task key in a field named task. Use all required tasks exactly once. For each requiredBefore task key, put its job id (chosen by you) in the after dependency list. Include an empty blockers array unless a real scope blocker exists. The runtime independently enforces this; the brief cannot grant new capabilities. Treat verifiedHostPreflight as the authoritative availability data. When it says OK, do not invent missing images, credentials, or install prerequisites for the listed tasks. '+deliveryInstruction+' For a brief equal to the approved scope with passing preflight, blockers should be empty.':'';
  const format=profile?{
   type:'object',additionalProperties:false,required:['objective','jobs','supervision','blockers'],
   properties:{objective:{type:'string'},supervision:{type:'string'},blockers:{type:'array',items:{type:'string'}},
    jobs:{type:'array',items:{type:'object',additionalProperties:false,required:['id','role','task','objective','acceptance','after'],
     properties:{id:{type:'string'},role:{type:'string',enum:['A','B','C','D','E','F','G','S']},task:{type:'string',enum:Object.keys(profile.tasks)},
      objective:{type:'string'},acceptance:{type:'string'},after:{type:'array',items:{type:'string'}}}}}}
  }:'json';
  const raw=await jsonLimit(await fetchImpl('http://127.0.0.1:11434/api/generate',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(390000),headers:{'content-type':'application/json'},
   body:JSON.stringify({model:pin.name,stream:false,format,options:{temperature:0,num_predict:1500},
    system:system+instructions,prompt:JSON.stringify({brief,feedback,approvedExecutionProfile:profile,verifiedHostPreflight:preflight,availableRoles:Object.fromEntries(Object.entries(roles).map(([k,v])=>[k,v.name])),authority:profile?.id==='build-delivery'?'أنت مدير المهمة المصرح بها ضمن ملف تطبيق محدود. ينجز المضيف الموثوق إنشاء طلب مراجعة GitHub بعد القبول المستقل؛ يمنع الدمج أو النشر الإنتاجي أو الدفع. النقص في صلاحية الكتابة يؤجل التسليم فقط.':'أنت مدير شؤون التطبيق التجريبي. اجعل الخطة ملكك. لا وصول لأي حساب أو دفع أو نشر فعلي. مسؤوليتك خطة وتسليم موثّقان.'})})
  }),221184);
  if(raw.done!==true||typeof raw.response!=='string')throw Error('manager-response-incomplete');
  return JSON.parse(raw.response);
 };
}
export function openManager({databasePath,plan=managerModel(),enabled=true,orders=null,assurance=null,autoTick=true,preflight=null,delivery=null}){
 const db=new DatabaseSync(databasePath);
 db.exec(`PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS manager_orders(
 id TEXT PRIMARY KEY, brief TEXT NOT NULL, digest TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL,
 finished_at TEXT, plan TEXT, reason TEXT
 );
 CREATE UNIQUE INDEX IF NOT EXISTS manager_single_active ON manager_orders(state) WHERE state='planning';`);
 if(!db.prepare('PRAGMA table_info(manager_orders)').all().some(x=>x.name==='attempts'))
  db.exec('ALTER TABLE manager_orders ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1');
 if(!db.prepare('PRAGMA table_info(manager_orders)').all().some(x=>x.name==='profile_id'))
  db.exec('ALTER TABLE manager_orders ADD COLUMN profile_id TEXT');
 const supervisor=orders&&assurance?createSupervisor({db,orders,assurance,autoTick,delivery}):null;
 db.prepare("UPDATE manager_orders SET state='blocked',reason='interrupted-reconcile',finished_at=? WHERE state='planning'").run(iso());
 const get=db.prepare('SELECT * FROM manager_orders WHERE id=?');
 const jobs=new Set();let closed=false;
 const show=row=>({id:row.id,digest:row.digest,state:row.state,createdAt:row.created_at,finishedAt:row.finished_at,
   attempts:row.attempts,profile:row.profile_id,execution:supervisor?.view(row.id)??null,plan:row.plan?JSON.parse(row.plan):null,reason:row.reason});
 function submit(id,brief,profileId=null){
   const profile=profileId===null?null:selectManagerProfile(profileId);
   if(profileId!==null&&(!profile||!supervisor))return {error:'manager-profile-unapproved'};
   if(closed||!uuid.test(id??'')||!txt(brief,12000))return {error:'invalid-manager-order'};
   const digest=sha(brief);
   const old=get.get(id);
   if(old)return old.digest===digest&&old.profile_id===profileId?{order:show(old),duplicate:true}:{error:'manager-id-conflict'};
   if(db.prepare("SELECT id FROM manager_orders WHERE state='planning'").get())return {error:'manager-busy'};
   const timestamp=iso();
   if(!enabled){
    db.prepare("INSERT INTO manager_orders(id,brief,digest,state,created_at,finished_at,reason,profile_id) VALUES (?,?,?,'blocked',?,?,'manager-unconfigured',?)").run(id,brief,digest,timestamp,timestamp,profileId);
    return {order:show(get.get(id)),duplicate:false};
   }
   db.prepare("INSERT INTO manager_orders(id,brief,digest,state,created_at,profile_id) VALUES (?,?,?,'planning',?,?)").run(id,brief,digest,timestamp,profileId);
   startPlanning(id,brief,'',profile);
   return {order:show(get.get(id)),duplicate:false};
 }
 function startPlanning(id,brief,feedback='',profile=null){
   const finish=(value,reason)=>{if(!closed)db.prepare("UPDATE manager_orders SET state='blocked',plan=?,reason=?,finished_at=? WHERE id=? AND state='planning'")
    .run(value?JSON.stringify(value):null,reason,iso(),id);};
   const p=(async()=>{
    try{
     let host=null;
     if(profile&&preflight){
      try{host=await preflight(profile);}catch{}
      if(!host?.ok)return finish(null,'profile-preflight-blocked');
     }
     let value=await plan({id,brief,feedback,profile,preflight:host});
     if(closed)return;
     if(!profile){
      if(!validManagerPlan(value))return finish(null,'manager-plan-unverified');
      return finish(value,'no-approved-execution-profile');
     }
     let admitted=admitManagerPlan(value,profile);
     if(!admitted.ok&&get.get(id)?.attempts===1){
      db.prepare("UPDATE manager_orders SET attempts=2 WHERE id=? AND state='planning'").run(id);
      value=await plan({id,brief,profile,preflight:host,feedback:'The previous proposal was rejected by the admission gate: '+admitted.reason+'. Re-plan from the same brief. Use exact task keys and correct after dependencies. No worker ran.'});
      if(closed)return;
      admitted=admitManagerPlan(value,profile);
     }
     if(!admitted.ok)return finish(null,admitted.reason);
     supervisor.begin(id,profile,value,admitted);
    }catch{return finish(null,'manager-runtime-unavailable');}
   })();
   jobs.add(p);void p.finally(()=>jobs.delete(p)).catch(()=>{});
 }
 // A bounded re-plan stays on the same order. It does not send a new user ticket
 // or start an executor, and cannot replay an uncertain implementation attempt.
 function revise(id){
  if(!enabled||closed||!uuid.test(id??''))return {error:'manager-revision-unavailable'};
  const row=get.get(id);
  if(!row||row.state!=='blocked'||row.attempts!==1||!['manager-plan-unverified','no-approved-execution-profile'].includes(row.reason))
   return {error:'manager-revision-unavailable'};
  if(db.prepare("SELECT id FROM manager_orders WHERE state='planning'").get())return {error:'manager-busy'};
  const u=db.prepare("UPDATE manager_orders SET state='planning',attempts=2,plan=NULL,reason=NULL,finished_at=NULL WHERE id=? AND state='blocked' AND attempts=1").run(id);
  if(u.changes!==1)return {error:'manager-revision-unavailable'};
  startPlanning(id,row.brief,'المراجعة السابقة لم تعتمد الخطة. صحح التبعيات ضمن نفس نطاق التكليف، ولا تدّع التنفيذ.',selectManagerProfile(row.profile_id));
  return {order:show(get.get(id))};
 }
 function download(id,workerJobId){
  if(!uuid.test(id??'')||!uuid.test(workerJobId??''))return null;
  const row=get.get(id),receipt=supervisor?.view(id)?.receipt;
  if(row?.state!=='completed'||receipt?.orderId!==id||receipt?.method!=='local-download')return null;
  const proof=receipt.artifacts?.find(a=>a.workerJobId===workerJobId);
  const artifact=proof&&assurance.artifact(workerJobId);
  return artifact&&artifact.filename===proof.filename&&sha(artifact.contents)===proof.sha256?artifact:null;
 }
 return {submit,revise,download,reconcileDelivery:id=>supervisor?.reconcileDelivery(id)??{error:'delivery-reconcile-unavailable'},get:id=>{const row=get.get(id);return row?show(row):null;},tick:()=>supervisor?.tick(),snapshot:()=>({enabled,profiles:supervisor?listManagerProfiles():[],
   orders:db.prepare('SELECT * FROM manager_orders ORDER BY rowid DESC LIMIT 12').all().map(show)}),
   close(){closed=true;supervisor?.close();db.close();},waitForIdle:()=>Promise.allSettled([...jobs])};
}
