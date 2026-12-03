import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {recoverQa} from '../assurance/service.mjs';
import {modelPin} from '../frontend/agent.mjs';
import {roles,contractVersion} from './contracts.mjs';

const oid=/^sha256:[a-f0-9]{64}$/;
const run=promisify(execFile);
const known={
 build:'https://github.com/overurdream-collab/AI-Software-Factory/actions/runs/47031239011',
 delivery:'https://github.com/overurdream-collab/AI-Software-Factory/pull/33',
 react:'https://github.com/overurdream-collab/AI-Software-Factory/actions/runs/47038362155',
 flutter:'https://github.com/overurdream-collab/AI-Software-Factory/actions/runs/47037884666/job/144018571725'
};
async function probeImage(id,profile){
 if(!oid.test(id??''))return false;
 try{
  // The build worker pins a node registry manifest; frontend workers pin local image IDs.
  if(profile==='build'){
   const {stdout}=await run('docker',['image','inspect','--format','{{json .RepoDigests}}','node@'+id],{timeout:4000,maxBuffer:8192,windowsHide:true});
   const refs=JSON.parse(stdout);
   return Array.isArray(refs)&&refs.some(x=>typeof x==='string'&&x.endsWith('@'+id));
  }
  const {stdout}=await run('docker',['image','inspect','--format','{{.Id}}',id],{timeout:4000,maxBuffer:4096,windowsHide:true});
  return stdout.trim()===id;
 }catch{return false;}
}
async function probeModel(fetchImpl){
 try{
  const r=await fetchImpl('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(3500),redirect:'error'});
  if(!r.ok||!r.body)return false;
  let n=0;const chunks=[];
  for await(const c of r.body){n+=c.byteLength;if(n>262144)return false;chunks.push(Buffer.from(c));}
  const db=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  return Array.isArray(db.models)&&db.models.some(x=>(x.name===modelPin.name||x.model===modelPin.name)&&x.digest===modelPin.digest);
 }catch{return false;}
}
export function createReadiness({assurance,orders,frontendImages,buildImage,fetchImpl=fetch,inspectImage=probeImage}){
 let cached=null,pending=null;
 return async function read(){
  if(cached&&Date.now()-cached.ts<25000)return cached.report;
  if(pending)return pending;
  pending=(async()=>{
   const setup=assurance.snapshot();
   const safe=async f=>{try{return await f();}catch{return false;}};
   const [model,b,react,flutter,qa]=await Promise.all([
    safe(()=>probeModel(fetchImpl)),safe(()=>inspectImage(setup.codingConfigured?buildImage:null,'build')),
    safe(()=>inspectImage(frontendImages.react)),safe(()=>inspectImage(frontendImages.flutter)),safe(()=>recoverQa({fetchImpl}))
   ]);
   const docket=orders.snapshot(), disk=orders.health()===true;
   const report=(id,state,summary,extra={})=>({id,...roles[id],state,summary,...extra});
   const reviewJobs=setup.jobs.filter(x=>x.kind==='review'&&x.result?.release);
   const recentSecurity=reviewJobs[0]?.result?.security?.status;
   const provenFrontend=setup.jobs.filter(x=>x.kind==='coding'&&x.result?.agent==='frontend'&&x.result.status==='pass').map(x=>x.profile);
   const reportRows=[
    report('A',model?'preflight':'blocked',model?'وجدت النموذج المحلي ببصمته؛ إنتاج مخرج جديد غير مستنتج من هذا الفحص.':'Ollama أو النموذج المثبت غير ظاهر لهذه اللوحة.'),
    report('B',model&&b?'preflight':'blocked',model&&b?'المتطلبات المحلية الأولية موجودة لمسار التطبيق الثابت.':'التنفيذ المحلي يحتاج النموذج وصورة Docker وتفعيل مسار B.',{previous:known.build}),
    report('C','manual','التسليم الحي أثبت سابقًا في GitHub. الكتابة إلى GitHub غير مفعلة من هذه اللوحة؛ المخرجات للتنزيل أو المراجعة فقط.',{previous:known.delivery}),
    report('D',disk?'operational':'blocked',disk?'سجل التكليفات يقرأ ويكتب محلياً؛ النتيجة الملتبسة لا تعاد تلقائياً.':'تعذر التحقق من سلامة سجل التكليفات.'),
    report('E',b||react||flutter?'preflight':'blocked',b||react||flutter?'على الأقل صورة فحص واحدة موجودة محليًا. دليل العزل يتأكد مع تشغيل كل مهمة.':'لم يثبت وجود صورة Docker لأي مسار في هذه البيئة.'),
    report('F',qa?.status==='pass'?'operational':'blocked',qa?.status==='pass'?'اللوحة استرجعت فحص القبول المطابق لنسخة التطبيق؛ قرار الجاهزية يتطلب أدلة المراجعة.':'دليل الاختبارات المستقلة المطابق غير متاح الآن.',{previous:known.build}),
    report('G',model&&(react||flutter)?'preflight':'blocked',model&&(react||flutter)?'تتوفر متطلبات مسار واجهات واحد على الأقل محلياً.':'التأهيل الحي موجود في GitHub؛ التحقق من التشغيل المحلي ما زال يتطلب النموذج والصور.',{frameworks:{react,flutter},localAccepted:[...new Set(provenFrontend)],previousReact:known.react,previousFlutter:known.flutter}),
    report('S',recentSecurity?'operational':'preflight',recentSecurity?'أجرى الوكيل الفحص الدفاعي في هذه اللوحة؛ راجع النتيجة وحدودها.':'أرسل مهمة المراجعة لتشغيل الفحص الدفاعي على اللقطة المصرح بها.')
   ];
   const result={checkedAt:new Date().toISOString(),contractVersion,scope:'authorized-pilots-only',runtime:'local-on-demand',queueDepth:docket.orders.filter(o=>['queued','running','dispatching'].includes(o.state)).length,roles:reportRows};
   cached={ts:Date.now(),report:result};return result;
  })().finally(()=>{pending=null;});
  return pending;
 };
}

// Operational inputs come from trusted server options; a manager brief cannot provide them.
export function createManagerPreflight({assurance,frontendImages={},buildImage,fetchImpl=fetch,inspectImage=probeImage}){
 return async profile=>{
  const workers=Object.entries(profile.tasks).filter(([,v])=>v.kind==='coding');
  if(!workers.length)return {ok:false,checks:[],reason:'profile-has-no-executor'};
  const configured=assurance.snapshot();
  const model=await probeModel(fetchImpl);
  const checks=await Promise.all(workers.map(async([task,spec])=>{
   const isConfigured=spec.profile===null?configured.codingConfigured===true:configured.frontendProfiles?.includes(spec.profile)===true;
   const image=spec.profile===null?buildImage:frontendImages[spec.profile];
   let imagePresent=false;
   if(isConfigured&&oid.test(image??''))try{imagePresent=await inspectImage(image,spec.profile??'build')===true;}catch{}
   return {task,configured:isConfigured,imagePresent};
  }));
  return {ok:model&&checks.every(x=>x.configured&&x.imagePresent),model,checks};
 };
}
