import {DatabaseSync} from 'node:sqlite';
import {taskCatalog,ownTask,contractVersion} from './contracts.mjs';
import {validateWorkIntent} from './intent.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const publicReasons={
 'handoff-uncertain':'توقف قبل تأكيد الإسناد. لا إعادة تشغيل تلقائية.',
 'runner-unconfigured':'البيئة أو الوكيل المطلوب غير مهيأ في هذه اللوحة.',
 'unverifiable-job':'سجل الوكيل المرتبط مفقود أو غير قابل للتحقق.',
 'runner-blocked':'توقف التنفيذ؛ انظر إلى سجل الوكيل لمعرفة السبب.',
 'check-failed':'انتهت المراجعة بنتيجة تمنع اعتماد النسخة.',
 'evidence-missing':'اكتمل العمل دون دليل قبول كافٍ.',
 'capacity':'قائمة الطلبات ممتلئة حالياً.'
};
const reasonText=x=>publicReasons[x]||null;
const stamp=()=>new Date().toISOString();
export function openWorkOrders({databasePath,assurance,autoTick=true}){
 const db=new DatabaseSync(databasePath);
 db.exec(`PRAGMA busy_timeout=2500; PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS work_orders(
 id TEXT PRIMARY KEY, task TEXT NOT NULL, version TEXT NOT NULL,
 state TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL,
 job_id TEXT, reason TEXT,
 CHECK(state IN ('queued','dispatching','running','completed','failed','blocked'))
 );
 CREATE TABLE IF NOT EXISTS work_events(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL,
 state TEXT NOT NULL, at TEXT NOT NULL, reason TEXT
 );`);
 if(!db.prepare('PRAGMA table_info(work_orders)').all().some(c=>c.name==='intent'))db.exec('ALTER TABLE work_orders ADD COLUMN intent TEXT');
 const one=db.prepare('SELECT * FROM work_orders WHERE id=?');
 const events=db.prepare('SELECT state,at,reason FROM work_events WHERE order_id=? ORDER BY seq DESC LIMIT 12');
 const event=db.prepare('INSERT INTO work_events(order_id,state,at,reason) VALUES (?,?,?,?)');
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 function move(row,next,{jobId=row.job_id,reason=null}={}){
  const at=stamp();
  const r=db.prepare('UPDATE work_orders SET state=?,updated=?,job_id=?,reason=? WHERE id=? AND state=?')
   .run(next,at,jobId,reason,row.id,row.state);
  if(r.changes!==1)throw Error('work-order-state-changed');
  event.run(row.id,next,at,reason);
 }
 // A crash between dispatch and commit is not permission to dispatch a second time.
 tx(()=>{for(const row of db.prepare("SELECT * FROM work_orders WHERE state='dispatching'").all())move(row,'blocked',{reason:'handoff-uncertain'});});
 function view(row){
  const task=ownTask(row.task);
  let job=null;
  if(row.job_id){try{job=assurance.getJob(row.job_id);}catch{}}
  const execution=job?.result;
  return {id:row.id,task:row.task,title:task?.title??'مسار غير معتمد',role:task?.role??'—',version:row.version,state:row.state,
   at:row.created,updated:row.updated,intentDigest:row.intent?JSON.parse(row.intent).digest:null,reason:reasonText(row.reason),jobId:row.job_id,
   evidence:execution?{qa:execution.qa?.status??null,security:execution.security?.status??null,
    verdict:execution.release?.status??execution.status??null,artifactAvailable:execution.artifactAvailable===true,
    summary:execution.release?.summary??execution.summary??null}:null,
   events:events.all(row.id).reverse().map(x=>({...x,reason:reasonText(x.reason)}))};
 }
 let closed=false,ticking=false,timer;
 function tick(){
  if(closed||ticking)return;
  ticking=true;
  try{
   for(const row of db.prepare("SELECT * FROM work_orders WHERE state='running'").all()){
    const job=assurance.getJob(row.job_id);
    if(job?.state==='running')continue;
    tx(()=>{
     if(!job||!job.result)return move(row,'blocked',{reason:'unverifiable-job'});
     const verdict=job.result.release?.status??job.result.status;
     if(['pass','ready'].includes(verdict)&&job.state==='complete')return move(row,'completed');
     if(['fail','not-ready'].includes(verdict))return move(row,'failed',{reason:'check-failed'});
     move(row,'blocked',{reason:verdict==='blocked'||job.state==='blocked'?'runner-blocked':'evidence-missing'});
    });
   }
   const claimed=tx(()=>{
    if(db.prepare("SELECT 1 FROM work_orders WHERE state IN ('running','dispatching')").get())return null;
    const row=db.prepare("SELECT * FROM work_orders WHERE state='queued' ORDER BY rowid LIMIT 1").get();
    if(!row)return null;
    move(row,'dispatching');return one.get(row.id);
   });
   if(!claimed)return;
   const task=ownTask(claimed.task);
   if(!task||claimed.version!==contractVersion)return tx(()=>move(claimed,'blocked',{reason:'runner-unconfigured'}));
   let handed;
   try{handed=assurance.start(task.kind,task.profile,claimed.intent?JSON.parse(claimed.intent):null);}catch{return tx(()=>move(claimed,'blocked',{reason:'handoff-uncertain'}));}
   tx(()=>{
    if(handed?.error==='already-running')return move(claimed,'queued');
    if(handed?.error)return move(claimed,'blocked',{reason:'runner-unconfigured'});
    if(!uuid.test(handed?.id??'')||handed?.state!=='running')return move(claimed,'blocked',{reason:'handoff-uncertain'});
    move(claimed,'running',{jobId:handed.id});
   });
  }finally{ticking=false;}
 }
 function submit(id,key,intent=null){
  if(!uuid.test(id??'')||!ownTask(key))return {error:'invalid-order'};
  if(intent!==null&&!validateWorkIntent(intent,key))return {error:'invalid-intent'};
  const serialized=intent===null?null:JSON.stringify(validateWorkIntent(intent,key));
  const out=tx(()=>{
   const old=one.get(id);
   if(old)return old.task===key&&(old.intent??null)===serialized?{order:view(old),duplicate:true}:{error:'id-conflict'};
   if(db.prepare("SELECT count(*) AS n FROM work_orders WHERE state IN ('queued','dispatching','running')").get().n>=16)return {error:'capacity'};
   const at=stamp();
   db.prepare("INSERT INTO work_orders(id,task,version,state,created,updated,intent) VALUES (?,?,?,'queued',?,?,?)").run(id,key,contractVersion,at,at,serialized);
   event.run(id,'queued',at,null);
   return {order:view(one.get(id)),duplicate:false};
  });
  if(autoTick&&!out.duplicate&&!out.error)queueMicrotask(safeTick);
  return out;
 }
 const safeTick=()=>{try{tick();}catch{/* durable state is retained; next tick may recover observation only. */}};
 if(autoTick){timer=setInterval(safeTick,1200);timer.unref();queueMicrotask(safeTick);}
 return {submit,tick,get(id){const row=one.get(id);return row?view(row):null;},close(){closed=true;clearInterval(timer);db.close();},
  snapshot(){return {contractVersion,catalog:taskCatalog,orders:db.prepare('SELECT * FROM work_orders ORDER BY rowid DESC LIMIT 24').all().map(view)};},
  health(){return db.prepare('PRAGMA quick_check(1)').get()?.quick_check==='ok';}};
}
