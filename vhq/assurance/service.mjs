import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {runSecurityAgent} from './security-agent.mjs';
import {evaluateRelease} from './release-agent.mjs';
import {validateWorkIntent} from '../operations/intent.mjs';

export const PILOT=Object.freeze({
 repository:'overurdream-collab/AI-Software-Factory',
 revision:'ae5004bd3d9628123c0aa768ad7bdc215f19b057',
 checkId:143998316027,
 workflowRun:47031239011,
 checkName:'Factory app pilot acceptance',
 sourcePath:'fixtures/app-pilot',
 candidateTree:'656cc1ca00017d8eb6db4c2e62fc18d0af8c0429',
 knownUnmet:['تحميل المهام عند إعادة تحميل الصفحة','حد حجم طلب الإضافة'],
 releaseProfile:'pilot'
});
const verdicts=new Set(['pass','fail','blocked']);
const urls={api:'https://api.github.com/repos/',web:'https://github.com/'};
const utc=()=>new Date().toISOString();

export async function recoverQa({pilot=PILOT,fetchImpl=fetch}={}){
 const {repository,revision,checkId,workflowRun,checkName}=pilot;
 const row=(status,summary,extra={})=>({id:'independent-qa',status,revision,summary,...extra});
 const evidenceUrl=urls.web+repository+'/actions/runs/'+workflowRun;
 const githubCheckUrl=urls.web+repository+'/runs/'+checkId;
 try{
  const response=await fetchImpl(urls.api+repository+'/check-runs/'+checkId,{
   redirect:'error',signal:AbortSignal.timeout(8500),
   headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}
  });
  if(!response.ok)return row('blocked','تعذر استرجاع فحص الجودة من GitHub.',{evidenceUrl});
  const raw=await response.text();
  if(raw.length>65536)return row('blocked','بيانات الفحص غير صالحة.',{evidenceUrl});
  const c=JSON.parse(raw);
  if(c.id!==checkId||c.head_sha!==revision||c.name!==checkName||c.app?.slug!=='github-actions'||![evidenceUrl,githubCheckUrl].includes(c.details_url)||c.status!=='completed')
   return row('blocked','مصدر الفحص أو النسخة لا يطابقان سجل الإصدار.',{evidenceUrl});
  if(c.conclusion==='success'){
   const data=JSON.parse(c.output?.summary??'null'), cases=data?.tests;
   if(data?.testedCommit!==revision||data?.candidateTree!==pilot.candidateTree||cases?.total!==7||cases?.passed!==7||cases?.failed!==0||cases?.skipped!==0||cases?.todo!==0)
    return row('blocked','الشهادة لا تثبت نجاح الاختبارات السبعة لهذه الشجرة بالضبط.',{evidenceUrl,checkId});
   return row('pass','نجحت ٧ اختبارات مستقلة لنفس النسخة على GitHub.',{evidenceUrl,checkId});
  }
  if(['failure','timed_out','action_required'].includes(c.conclusion))return row('fail','فشل فحص الجودة على النسخة المرتبطة.',{evidenceUrl,checkId});
  return row('blocked','لا توجد نتيجة نجاح مؤكدة للفحص.',{evidenceUrl,checkId});
 }catch{return row('blocked','دليل الاختبارات غير متاح الآن؛ لا يُعتمد الإصدار.',{evidenceUrl});}
}

export function openAssurance({repositoryPath,databasePath,dispatch,frontend=null,frontendProfiles=[],fetchImpl=fetch,pilot=PILOT,securityRunner=runSecurityAgent,qaRunner=recoverQa}){
 const db=new DatabaseSync(databasePath);
 db.exec(`PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS assurance_jobs(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, revision TEXT NOT NULL,
 state TEXT NOT NULL, created TEXT NOT NULL, finished TEXT, result TEXT,
 CHECK (kind IN ('review','coding')),
 CHECK (state IN ('running','complete','blocked'))
 );
 CREATE UNIQUE INDEX IF NOT EXISTS assurance_running ON assurance_jobs(kind) WHERE state='running';`);
 if(!db.prepare('PRAGMA table_info(assurance_jobs)').all().some(c=>c.name==='profile'))db.exec('ALTER TABLE assurance_jobs ADD COLUMN profile TEXT');
 if(!db.prepare('PRAGMA table_info(assurance_jobs)').all().some(c=>c.name==='intent'))db.exec('ALTER TABLE assurance_jobs ADD COLUMN intent TEXT');
 db.prepare("UPDATE assurance_jobs SET state='blocked',finished=?,result=? WHERE state='running'").run(utc(),JSON.stringify({reason:'انقطع تشغيل اللوحة قبل تسجيل النتيجة. أعد التحقق يدوياً.'}));
 const select=db.prepare('SELECT * FROM assurance_jobs ORDER BY rowid DESC LIMIT 24');
 const finish=db.prepare('UPDATE assurance_jobs SET state=?,finished=?,result=?,revision=COALESCE(?,revision) WHERE id=? AND state=\'running\'');
 const pending=new Set();
 let closed=false;
 function getJob(id){
  const row=db.prepare('SELECT * FROM assurance_jobs WHERE id=?').get(id);
  if(!row)return null;
  const {intent:privateIntent,...publicRow}=row;
  const intentDigest=privateIntent?JSON.parse(privateIntent).digest:null;
  if(!row.result)return {...publicRow,intentDigest,result:null};
  const {patch,...result}=JSON.parse(row.result);
  return {...publicRow,intentDigest,result:{...result,artifactAvailable:typeof patch==='string'}};
 }
 function snapshot(){
  return {repository:pilot.repository,revision:pilot.revision,scope:'pilot-only',codingConfigured:typeof dispatch==='function',frontendProfiles,jobs:select.all().map(x=>{
   const {intent:privateIntent,...publicRow}=x;
   const intentDigest=privateIntent?JSON.parse(privateIntent).digest:null;
   if(!x.result)return {...publicRow,intentDigest,result:null};
   const {patch,...result}=JSON.parse(x.result);
   return {...publicRow,intentDigest,result:{...result,artifactAvailable:typeof patch==='string'}};
  })};
 }
 async function review(){
  const {revision,sourcePath}=pilot;
  const blockedSecurity=()=>({agent:'security',revision,status:'blocked',checks:[{id:'source-scan',status:'blocked',summary:'تعذر فحص الشفرة المحلية لهذا الإصدار.'}]});
  const getSecurity=async()=>{
   try{
    const x=await securityRunner({repositoryPath,revision,scopePaths:[sourcePath],profile:'pilot'});
    return x?.agent==='security'&&x.revision===revision&&verdicts.has(x.status)&&Array.isArray(x.checks)?x:blockedSecurity();
   }catch{return blockedSecurity();}
  };
  const getQa=async()=>{
   try{return await qaRunner({pilot,fetchImpl});}catch{return {id:'independent-qa',status:'blocked',revision,summary:'تعذّر التحقق من الدليل.'};}
  };
  const [security,qa]=await Promise.all([getSecurity(),getQa()]);
  const followUp=pilot.knownUnmet?.length?{id:'pilot-requirements',status:'fail',revision,
   summary:'لم تتحقق المتطلبات في هذا الرأس: '+pilot.knownUnmet.join('، ')+'.'}:null;
  const release=evaluateRelease({revision,requiredChecks:followUp?['independent-qa','pilot-requirements']:['independent-qa'],checks:followUp?[qa,followUp]:[qa],security});
  return {security,qa,release,production:{status:'blocked',summary:'هذا ملف قبول للتجربة فقط. النشر والإصدار الإنتاجي غير معتمدين.'}};
 }
 function start(kind,profile=null,intent=null){
  if(intent!==null&&(!validateWorkIntent(intent)||kind!=='coding'||intent.task!==({react:'react-component',flutter:'flutter-component'}[profile]??'build-pilot')))return {error:'invalid-intent'};
  if(closed||!['review','coding'].includes(kind))return {error:'invalid-job'};
  if(profile!==null&&(kind!=='coding'||!['react','flutter'].includes(profile)||!frontendProfiles.includes(profile)||typeof frontend!=='function'))return {error:'frontend-unconfigured'};
  if(kind==='coding'&&profile===null&&typeof dispatch!=='function')return {error:'coding-unconfigured'};
  if(db.prepare("SELECT id FROM assurance_jobs WHERE kind=? AND state='running'").get(kind))return {error:'already-running'};
  const id=randomUUID(),created=utc();
  db.prepare("INSERT INTO assurance_jobs(id,kind,revision,state,created,profile,intent) VALUES (?,?,?,'running',?,?,?)").run(id,kind,pilot.revision,created,profile,intent===null?null:JSON.stringify(validateWorkIntent(intent)));
  const job=Promise.resolve().then(kind==='review'?review:profile?()=>frontend(profile,intent):()=>dispatch(intent)).then(
   result=>{if(!closed)finish.run(result?.status==='blocked'?'blocked':'complete',utc(),JSON.stringify(result??{reason:'لم تصل نتيجة.'}),/^[a-f0-9]{40}$/.test(result?.revision??'')?result.revision:null,id);},
   ()=>{if(!closed)finish.run('blocked',utc(),JSON.stringify({reason:'تعذر إكمال المهمة؛ لا تعتمد نتيجة سابقة.'}),null,id);}
  ).catch(()=>{if(!closed)finish.run('blocked',utc(),JSON.stringify({reason:'تعذر حفظ الدليل.'}),null,id);});
  pending.add(job);void job.finally(()=>pending.delete(job)).catch(()=>{});
  return {id,kind,profile,state:'running',created};
 }
 function artifact(id){
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))return null;
  const raw=db.prepare("SELECT result FROM assurance_jobs WHERE id=? AND kind='coding' AND state='complete'").get(id)?.result;
  if(!raw)return null;
  const result=JSON.parse(raw);
  if(!['coding','frontend'].includes(result.agent)||result.status!=='pass'||typeof result.patch!=='string'||Buffer.byteLength(result.patch)>16384)return null;
  const filename=result.agent==='frontend'?{react:'StatusBadge.tsx',flutter:'status_badge.dart'}[result.profile]:'factory-candidate.patch';
  return filename?{filename,contents:result.patch}:null;
 }
 const close=()=>{closed=true;db.close();};
 return {snapshot,getJob,start,artifact,close,waitForIdle:()=>Promise.allSettled([...pending])};
}
