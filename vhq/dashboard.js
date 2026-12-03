const $=id=>document.getElementById(id);
function applyTheme(theme){const light=theme==='light';document.documentElement.dataset.theme=light?'light':'dark';$('theme-toggle').textContent=light?'☾ الوضع الليلي':'☀ الوضع النهاري';$('theme-toggle').setAttribute('aria-pressed',String(light));}
let savedTheme='dark';try{savedTheme=localStorage.getItem('vhq-theme')||'dark';}catch{}applyTheme(savedTheme);
$('theme-toggle').onclick=()=>{const next=document.documentElement.dataset.theme==='light'?'dark':'light';applyTheme(next);try{localStorage.setItem('vhq-theme',next);}catch{}};
function updateClock(){$('hq-clock').textContent=new Intl.DateTimeFormat('ar-YE',{timeZone:'Asia/Aden',dateStyle:'medium',timeStyle:'short'}).format(new Date());}
updateClock();setInterval(updateClock,30000);
function renderCampusRuntime(snapshot){const counts=snapshot?.state==='snapshot'?snapshot.counts:null;const total=counts?['queued','running','review','accepted','blocked'].reduce((n,k)=>n+counts[k],0):null;for(const [id,v] of [['hq-total',total],['hq-running',counts?.running],['hq-review',counts?.review],['hq-accepted',counts?.accepted]])$(id).textContent=v==null?'—':String(v);$('hq-source').textContent=counts?'آخر قراءة من قاعدة المصنع: '+new Date(snapshot.checkedAt).toLocaleTimeString('ar-YE')+' · نشاط الأفراد غير مثبت':'قاعدة تشغيل المصنع غير متصلة أو لم تُقرأ';}
function renderCampusIssues(rows){renderCampusEvents(rows);for(const id of ['A','B','C','D','E','F']){const item=rows?.find(a=>a.agent===id),room=document.querySelector('[data-room="'+id+'"]');room.dataset.issue=item?.state||'unknown';$('office-'+id).textContent=item?.state==='open'?'قضية مفتوحة · التشغيل غير مثبت':item?.state==='closed'?'قضية مغلقة · التشغيل غير مثبت':'التنفيذ غير متحقق';}}
const campusAgents=['A','B','C','D','E','F'];
const campusNames={A:'المحركات والنماذج',B:'التطوير البرمجي',C:'GitHub والتسليم',D:'الحالة والاستعادة',E:'بيئة التشغيل والعزل',F:'الجودة والقبول'};
const campusHomes={A:[140,300],B:[380,300],C:[620,300],D:[860,300],E:[380,510],F:[620,510]};
const campusSeats={A:[125,75],B:[180,68],C:[235,75],D:[125,153],E:[180,158],F:[235,153]};
let campusIssues=[],selectedAgent=null,meetingActive=false,meetingMoving=false;
const positions=structuredClone(campusHomes);
function walkAgent(id,target){
 const el=$('avatar-'+id),from=positions[id].slice(),home=campusHomes[id],going=meetingActive;
 const door=[home[0],home[1]+55],hall=[home[0],home[1]+70],cross=[260,home[1]+70];
 const route=going?[from,door,hall,cross,[260,195],[180,195],[180,178],target]:[from,[180,178],[180,195],[260,195],cross,hall,door,target];
 const lengths=route.slice(1).map((p,i)=>Math.hypot(p[0]-route[i][0],p[1]-route[i][1])),distance=lengths.reduce((a,b)=>a+b,0);
 const duration=matchMedia('(prefers-reduced-motion: reduce)').matches?0:Math.max(900,distance*4);
 el.dataset.moving='true';return new Promise(resolve=>{let start;function frame(now){start??=now;let progress=duration?Math.min(1,(now-start)/duration):1;let d=progress*distance,i=0;while(i<lengths.length-1&&d>lengths[i]){d-=lengths[i];i++;}const q=lengths[i]?d/lengths[i]:1;const p=progress===1?target:[route[i][0]+(route[i+1][0]-route[i][0])*q,route[i][1]+(route[i+1][1]-route[i][1])*q];positions[id]=p.slice();el.setAttribute('transform','translate('+p[0]+' '+p[1]+')');if(progress<1)requestAnimationFrame(frame);else{el.dataset.moving='false';resolve();}}requestAnimationFrame(frame);});
}
async function setMeeting(active){if(meetingMoving||meetingActive===active)return;meetingActive=active;meetingMoving=true;$('meeting-call').disabled=true;$('meeting-end').disabled=true;$('meeting-status').textContent=active?'استدعاء بصري: الشخصيات تتجه إلى غرفة الاجتماعات…':'الشخصيات تعود إلى مكاتبها…';try{await Promise.all(campusAgents.map(id=>walkAgent(id,active?campusSeats[id]:campusHomes[id])));$('meeting-status').textContent=active?'اجتماع بصري: وصلت الشخصيات الست. لا يوجد اتصال اجتماع حي بالوكلاء بعد.':'انتهى الاجتماع البصري؛ عادت الشخصيات إلى المكاتب.';}finally{meetingMoving=false;$('meeting-call').disabled=meetingActive;$('meeting-end').disabled=!meetingActive;}}
$('meeting-call').onclick=()=>setMeeting(true);$('meeting-end').onclick=()=>setMeeting(false);
function openAgent(id){selectedAgent=id;const a=campusIssues.find(x=>x.agent===id);$('agent-dialog-title').textContent='الوكيل '+id+' — '+campusNames[id];$('agent-dialog-status').textContent=a?.updatedAt?'آخر تحديث للقضية: '+new Date(a.updatedAt).toLocaleString('ar-YE')+' · التنفيذ المباشر غير متحقق':'لا توجد بيانات تشغيل مؤكدة';$('agent-issue-link').href='https://github.com/overurdream-collab/AI-Software-Factory/issues/'+(11+campusAgents.indexOf(id));$('agent-message').value='';$('agent-dialog').showModal();}
$('agent-close').onclick=()=>$('agent-dialog').close();
$('agent-draft').onclick=()=>{const msg=$('agent-message').value.trim();if(!msg||!selectedAgent)return;$('goal').value='إلى الوكيل '+selectedAgent+' — '+campusNames[selectedAgent]+'\n'+msg;$('goal').dispatchEvent(new Event('input'));$('agent-dialog').close();location.hash='executive';$('goal').focus();};
function activateCampus(el){if(el.dataset.agent)return openAgent(el.dataset.agent);const id=el.dataset.room;if(campusAgents.includes(id))return openAgent(id);if(id==='meeting')return setMeeting(true);if(el.dataset.section)location.hash=el.dataset.section;}
for(const el of document.querySelectorAll('#campus-scene [role=button]')){el.addEventListener('click',()=>activateCampus(el));el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();activateCampus(el);}});}
function renderCampusEvents(rows){campusIssues=rows||[];const box=$('campus-events');box.replaceChildren();const sorted=campusIssues.filter(a=>a.updatedAt).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));if(!sorted.length){box.textContent='لا توجد قراءة حديثة';return;}for(const a of sorted){const item=document.createElement('div'),letter=document.createElement('b'),label=document.createElement('span');item.className='campus-event';letter.textContent=a.agent;label.textContent='تحديث قضية #'+a.issue+' · '+new Date(a.updatedAt).toLocaleTimeString('ar-YE');item.append(letter,label);box.append(item);}}
function renderCampusEngines(){const box=$('campus-engines');box.replaceChildren();for(const [id,name] of [['openrouter','OpenRouter'],['gemini','Gemini'],['deepseek','DeepSeek'],['opencode','OpenCode'],['codex','Codex'],['groq','Groq'],['cerebras','Cerebras']]){const source=$('state-'+id),row=document.createElement('div'),title=document.createElement('strong'),state=document.createElement('span');row.className='campus-engine';title.textContent=name;state.textContent=source.textContent;state.dataset.tone=source.dataset.tone||'neutral';row.append(title,state);box.append(row);}}
renderCampusEngines();
let token='',channel='text',pending=null,busy=false,recognition;
let verifiedRouter=null,routerAttemptState=null;
const say=t=>{$('notice').textContent=t;};
async function api(path,body){const r=await fetch(path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});const j=await r.json();return {ok:r.ok,j,status:r.status};}
let engineBusy=new Set(),providerRows=[],openCodeReady=false,routerResult='';
function setEngine(id,text,tone='neutral'){const el=$('state-'+id);el.textContent=text;el.dataset.tone=tone;renderCampusEngines();}
function fillModels(id,models){const el=$(id==='opencode'?'model':'model-'+id),old=el.value;el.replaceChildren(new Option(models.length?'اختر النموذج':'لا توجد نماذج متاحة',''));for(const m of models){const o=new Option(m.label||m.id,m.id);el.add(o);}if(models.some(m=>m.id===old))el.value=old;el.disabled=!models.length;}
function updateRouterRecommendation(){const el=$('router-recommendation'),p=providerRows.find(p=>p.id==='openrouter'&&p.state==='catalog-verified'&&p.freeTier===true&&p.models?.length);const preferred=['nvidia/nemotron-3.5-lightning:free','google/gemma-4-31b-it:free','google/gemma-4-26b-a4b-it:free'];const candidate=p&&(preferred.find(m=>p.models.includes(m))||p.models[0]);el.textContent=routerAttemptState==='verified'&&verifiedRouter&&p?.models.includes(verifiedRouter)?'آخر اختبار ناجح: '+verifiedRouter+' — الحصة الحالية غير مضمونة':routerAttemptState==='blocked'?'توقف اختبار OpenRouter؛ راجع نتيجته قبل المحاولة مجدداً':candidate?'مرشح الاختبار: '+candidate+' — الحصة غير مثبتة':'لا يوجد مرشح مجاني مثبت التسعير حالياً';}
let runtimeBusy=false,runtimeTimer;
async function refreshRuntime(){if(!token||runtimeBusy)return;runtimeBusy=true;const status=$('runtime-status'),counts=$('runtime-counts'),tasks=$('runtime-tasks');try{const {ok,j}=await api('/api/runtime');if(!ok)throw Error('unavailable');renderCampusRuntime(j);counts.replaceChildren();tasks.replaceChildren();if(j.state!=='snapshot'){status.textContent=j.state==='not-configured'?'مسار قاعدة المصنع غير مضبوط (VHQ_FACTORY_DB)':'تعذر قراءة قاعدة المصنع؛ لا يمكن إثبات حالة التشغيل';return;}status.textContent=(j.testOnly?'قاعدة اختبار معزولة | ':'')+'آخر قراءة: '+new Date(j.checkedAt).toLocaleString('ar-YE')+' | صلاحية الحجز لا تثبت نشاط العملية؛ توقيت آخر نبض غير محفوظ';const names={queued:'انتظار',running:'تنفيذ مسجل',review:'مراجعة',accepted:'مقبول',blocked:'متوقف',expired:'حجز منتهي',unexpired:'حجز صالح'};for(const [key,val] of Object.entries(j.counts)){const card=document.createElement('article'),title=document.createElement('small'),number=document.createElement('strong');title.textContent=names[key]||key;number.textContent=String(val);card.append(title,number);counts.append(card);}for(const t of j.tasks){const card=document.createElement('article');const head=document.createElement('strong'),detail=document.createElement('p');head.textContent=t.id+' — '+(names[t.state]||t.state);detail.textContent='العامل: '+(t.owner||'غير مسند')+' | المحاولات: '+(t.attempts??'غير مسجل')+' | الحجز: '+({unexpired:'صالح',expired:'منتهي',unassigned:'غير مسند',none:'لا يوجد'}[t.lease])+(t.expiresAt?' | انتهاء: '+new Date(t.expiresAt).toLocaleString('ar-YE'):'');card.append(head,detail);tasks.append(card);}if(j.truncated)status.textContent+=' | عرض أول 200 مهمة';}catch{renderCampusRuntime(null);status.textContent='تعذر التحديث؛ لا تعتمد البيانات السابقة';counts.replaceChildren();tasks.replaceChildren();}finally{runtimeBusy=false;}}
$('runtime-refresh').onclick=refreshRuntime;
async function refreshAgents(){const b=$('agents-refresh'),box=$('agents-list'),status=$('agents-status');b.disabled=true;status.textContent='جارٍ قراءة GitHub...';try{const {ok,j}=await api('/api/agents/activity');if(!ok)throw Error('unavailable');renderCampusIssues(j.agents);box.replaceChildren();const names=['المحركات','عامل المشروع','GitHub والتسليم','الحالة والاستعادة','التشغيل والعزل','القبول المستقل'];for(const a of j.agents){const card=document.createElement('article'),icon=document.createElement('span'),title=document.createElement('strong'),state=document.createElement('small'),updated=document.createElement('small'),link=document.createElement('a');icon.className='agent-icon';icon.textContent=a.agent;title.textContent=names[a.agent.charCodeAt(0)-65];state.textContent=a.state==='open'?'قضية مفتوحة':a.state==='closed'?'قضية مغلقة':'تعذر القراءة: '+a.reason;updated.textContent=a.updatedAt?'آخر تحديث GitHub: '+new Date(a.updatedAt).toLocaleString('ar-YE'):'لا توجد بيانات حديثة';link.href=a.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='قضية #'+a.issue;const runtime=document.createElement('small');runtime.textContent='التنفيذ الفعلي: غير متحقق';card.append(icon,title,state,updated,runtime,link);box.append(card);}status.textContent='آخر قراءة: '+new Date(j.checkedAt).toLocaleString('ar-YE')+' — مصدر GitHub؛ لا يمثل نشاط العامل اللحظي';}catch{renderCampusIssues(null);status.textContent='تعذر تحديث النشاط؛ البيانات السابقة ليست حديثة';}finally{b.disabled=false;}}
$('agents-refresh').onclick=refreshAgents;
const independent=['openrouter','gemini','groq','cerebras'];
const providerLabels={'key-missing':'المفتاح غير مضبوط','catalog-verified':'متصل بالكتالوج','rate-limited':'حد الطلبات','auth-failed':'فشل المصادقة','access-denied':'الوصول مرفوض','timeout':'انتهاء المهلة','unavailable':'غير متاح'};
let catalogRequest=null;
async function refreshProviders(only=null){
 const ids=only?[only]:independent;
 for(const id of ids){setEngine(id,'جارٍ الفحص');$('check-'+id).disabled=true;}
 try{
  if(!catalogRequest)catalogRequest=api('/api/providers').finally(()=>{catalogRequest=null;});
  const {ok,j}=await catalogRequest;if(!ok)throw Error('unavailable');
  for(const p of j.providers){if(!ids.includes(p.id))continue;providerRows=providerRows.filter(q=>q.id!==p.id).concat(p);const connected=p.state==='catalog-verified';setEngine(p.id,providerLabels[p.state]||p.state,connected?'ok':p.state==='key-missing'?'neutral':'warn');fillModels(p.id,connected?(p.models||[]).map(id=>({id})):[]);const detail=$('detail-'+p.id);detail.textContent=connected?(p.id==='openrouter'&&p.freeTier===true?'فئة مجانية؛ الحصة غير مثبتة':'الكتالوج متاح؛ الفوترة والحصة غير مثبتتين'):'';
   if(p.id==='openrouter'&&connected&&p.freeTier===true&&p.models?.length){const s=$('model-openrouter');if(!s.value)s.value=p.models.find(m=>m==='nvidia/nemotron-3.5-lightning:free')||p.models[0];if(routerResult)detail.textContent=routerResult;else detail.textContent='فئة مجانية؛ زر الفحص يختبر النموذج المختار بموافقتك.';}
  }
 }catch{for(const id of ids){setEngine(id,'تعذر الاتصال','warn');fillModels(id,[]);$('detail-'+id).textContent='';providerRows=providerRows.filter(p=>p.id!==id);}}
 finally{for(const id of ids)$('check-'+id).disabled=engineBusy.has(id);updateRouterRecommendation();}
}
async function checkRouter(){
 if(engineBusy.has('openrouter'))return;
 const p=providerRows.find(p=>p.id==='openrouter'),modelID=$('model-openrouter').value;
 if(!p||p.state!=='catalog-verified'||p.freeTier!==true||!modelID||routerAttemptState){await refreshProviders('openrouter');return;}
 if(!confirm('إرسال اختبار جمع رقمين ثابت فقط دون بيانات المشروع أو تحويل مدفوع؟'))return;
 engineBusy.add('openrouter');routerAttemptState='pending';$('check-openrouter').disabled=true;setEngine('openrouter','جارٍ الاختبار');
 try{const {ok,j}=await api('/api/openrouter/pilot',{modelID,confirm:'single-free-synthetic-pilot'});if(ok){verifiedRouter=j.evidence.model;routerAttemptState='verified';routerResult='نجح: '+j.evidence.passed+'/'+j.evidence.tests+' | التكلفة: USD '+j.evidence.cost+' | '+j.evidence.generationId;}else{routerAttemptState='blocked';routerResult='توقف: '+j.error;}}
 catch{routerAttemptState='blocked';routerResult='انقطع الاتصال؛ راجع سجل OpenRouter ولا تكرر الطلب';}
 finally{engineBusy.delete('openrouter');$('check-openrouter').disabled=false;$('detail-openrouter').textContent=routerResult;setEngine('openrouter',routerAttemptState==='verified'?'اختبار ناجح':'اختبار متوقف',routerAttemptState==='verified'?'ok':'warn');updateRouterRecommendation();}
}
$('check-openrouter').onclick=checkRouter;
for(const id of independent.filter(id=>id!=='openrouter'))$('check-'+id).onclick=()=>refreshProviders(id);
async function refreshDeepseek(){if(engineBusy.has('deepseek'))return;engineBusy.add('deepseek');const box=$('deepseek-balance'),button=$('deepseek-refresh');button.disabled=true;setEngine('deepseek','جارٍ الفحص');try{const {ok,j}=await api('/api/deepseek/balance');if(!ok)throw Error('unavailable');const labels={'key-missing':'المفتاح غير مضبوط','insufficient-balance':'الرصيد غير كافٍ','grant-present-not-authorized':'رصيد ممنوح','no-confirmed-grant':'لا رصيد مجاني مؤكد'};setEngine('deepseek',labels[j.state]||j.state,j.state==='key-missing'?'neutral':'warn');box.textContent=(j.balances||[]).map(b=>b.currency+' | الإجمالي: '+b.total+' | الممنوح: '+b.granted+' | المشحون: '+b.toppedUp).join(' · ');$('model-deepseek').replaceChildren(new Option('كتالوج النماذج غير مربوط',''));}catch{setEngine('deepseek','تعذر الاتصال','warn');box.textContent='';}finally{button.disabled=false;engineBusy.delete('deepseek');}}
$('deepseek-refresh').onclick=refreshDeepseek;
async function refreshModels(){const s=$('model'),previous=s.value;setEngine('opencode','جارٍ الفحص');try{const {ok,j}=await api('/api/models?kind='+encodeURIComponent($('kind').value));if(!ok)throw Error(j.error||'HTTP error');openCodeReady=true;const labels={'verified-response':'نجح سابقاً','unverified':'الحصة غير مؤكدة','quota-reported':'نفاد حصة مُبلّغ','timeout-unknown':'انتهاء المهلة','attempt-blocked':'محاولة متوقفة'};fillModels('opencode',j.models.map(m=>({id:m.id,label:m.id+' — '+(labels[m.availability]||m.availability)})));if(j.models.some(m=>m.id===previous))s.value=previous;setEngine('opencode','متصل بالكتالوج','ok');$('recommendation').textContent=j.recommended?'OpenCode: '+j.recommended+' — ليست ضماناً للحصة':'OpenCode: لا يوجد نموذج مثبت الاستجابة';}catch(e){openCodeReady=false;fillModels('opencode',[]);setEngine('opencode','تعذر قراءة الكتالوج','warn');$('recommendation').textContent='OpenCode: '+e.message;}}
$('probe-model').onclick=async()=>{const modelID=$('model').value;if(!openCodeReady||!modelID){await refreshModels();return;}if(engineBusy.has('opencode')||!confirm('إرسال طلب نصي مجاني واحد للتحقق من الاستجابة؟'))return;engineBusy.add('opencode');const b=$('probe-model');b.disabled=true;setEngine('opencode','جارٍ الاختبار');try{const {ok,j}=await api('/api/model-probe',{modelID,confirm:'single-free-probe'});const labels={'verified-response':'استجابة مؤكدة وتكلفة صفر','quota-reported':'نفاد الحصة أو حد الطلبات','timeout-unknown':'انتهاء المهلة؛ الحصة مجهولة','attempt-blocked':'تعذر التحقق'};$('probe-result').textContent=ok?(labels[j.state]||j.state):(j.error||'فشل الفحص');}catch{$('probe-result').textContent='تعذر الاتصال؛ لا تكرر الطلب تلقائياً';}finally{engineBusy.delete('opencode');b.disabled=false;await refreshModels();}};
$('models-refresh').onclick=async()=>{const b=$('models-refresh');b.disabled=true;try{await Promise.allSettled([refreshModels(),refreshProviders(),refreshDeepseek()]);setEngine('codex','غير متحقق','neutral');$('detail-codex').textContent='آخر بلاغ: نفاد الحصة؛ لا يوجد موصل فحص مباشر.';$('model-codex').replaceChildren(new Option('غير مربوط',''));}finally{b.disabled=false;}};
$('kind').onchange=refreshModels;
async function refresh(){try{const {ok,j,status}=await api('/api/status');if(!ok){$('status').textContent=status===401?'رمز الدخول غير صحيح أو انتهت صلاحيته':'فشل الاتصال HTTP '+status;$('tasks').replaceChildren();return;}$('test-intake-panel').hidden=!j.testIntakeEnabled;$('test-intake-submit').disabled=!j.testIntakeEnabled;$('status').textContent=j.repository+' | '+(j.providers==='opencode-pilot-enabled'?'OpenCode: اختبار مجاني مفعّل':'المحركات غير متصلة')+' | الميزانية الإضافية: $0';$('tasks').replaceChildren();for(const t of j.assignments){const a=document.createElement('article');a.textContent=t.goal+' — '+t.state+' — '+t.projectId;if(t.pilot){const p=document.createElement('p');p.textContent='اختبار الجمع المعزول: '+t.pilot.state+(t.pilot.evidence?.passed?' | اختبارات ناجحة: '+t.pilot.evidence.passed:'');a.append(p);}else if(j.providers==='opencode-pilot-enabled'&&t.projectId==='pilot'&&t.kind==='coding'&&t.state==='queued'&&!t.deps.length){const b=document.createElement('button');b.textContent='تشغيل اختبار الجمع بالنموذج المختار';b.onclick=async()=>{const modelID=$('model').value;if(!modelID){say('اختر النموذج أولاً');return;}if(!confirm('تشغيل اختبار جمع رقمين ثابت فقط؛ لا ترسل بيانات المشروع ولا تنفذ التكليف العام. لا تستخدم أرصدة مدفوعة.'))return;b.disabled=true;say('جارٍ اختبار المحرك...');try{const {ok,j}=await api('/api/pilot',{id:t.id,confirm:'synthetic-addition-only',modelID});say(ok?'نجح الاختبار المعزول؛ لم يتم تسليم مشروع':('توقف الاختبار: '+(j.error||j.state)));}catch{say('انقطع الاتصال؛ راجع الحالة ولا تكرر التنفيذ');}await refresh();await refreshModels();};a.append(b);}$('tasks').append(a);}}catch{$('status').textContent='الاتصال غير متاح';$('tasks').replaceChildren();}}
$('connect').onclick=()=>{token=$('token').value.trim();$('token').value='';refresh();$('models-refresh').onclick();refreshAgents();refreshRuntime();refreshAssurance();refreshOrders();refreshReadiness();refreshManager();clearInterval(runtimeTimer);runtimeTimer=setInterval(refreshRuntime,10000);};$('refresh').onclick=refresh;
$('goal').oninput=()=>{pending=null;};
const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
$('voice').disabled=!Speech;
$('voice').onclick=()=>{if(!Speech||recognition)return;channel='voice';pending=null;recognition=new Speech();recognition.lang='ar-YE';recognition.onresult=e=>{$('goal').value=e.results[0][0].transcript;say('راجع النص قبل التأكيد');};recognition.onerror=()=>say('تعذر التعرف على الصوت؛ يمكنك الكتابة');recognition.onend=()=>{recognition=null;};try{recognition.start();}catch{recognition=null;}};
$('submit').onclick=async()=>{if(busy)return;if(!token){say('أدخل رمز المشغل واضغط اتصال أولاً');return;}busy=true;$('submit').disabled=true;try{const draft={projectId:$('project').value,text:$('goal').value,kind:$('kind').value,complexity:$('complexity').value,channel};const key=JSON.stringify(draft);if(!pending||pending.key!==key)pending={key,id:crypto.randomUUID()};const {ok,j,status}=await api('/api/intake',{...draft,id:pending.id,confirmedDigest:pending.digest});if(j.state==='awaiting-confirmation'){pending.digest=j.digest;say('راجع النص ثم اضغط تأكيد مرة أخرى');}else if(ok){say('تم حفظ التكليف؛ لم يبدأ التنفيذ');$('goal').value='';channel='text';pending=null;await refresh();}else say(status===401?'رمز الدخول غير صحيح أو انتهت صلاحيته؛ أعد الاتصال': 'رفض التكليف: HTTP '+status+' — '+(j.error||j.state||'unknown'));}catch{say('تعذر الاتصال. أعد المحاولة بنفس التكليف');}finally{busy=false;$('submit').disabled=false;}};

let testTaskId=null;
$('test-intake-submit').onclick=async()=>{if(!token||!confirm('تسجيل مهمة اصطناعية ثابتة في قاعدة الاختبار فقط؟ لا يبدأ التنفيذ.'))return;const b=$('test-intake-submit');b.disabled=true;testTaskId??='vhq-test-'+crypto.randomUUID();try{const {ok,j}=await api('/api/test-intake',{id:testTaskId,confirm:'isolated-synthetic-task'});$('test-intake-result').textContent=ok?j.id+' | '+j.disposition+' | '+j.state+' | '+j.database:'لم يثبت الحفظ؛ أعد التحقق بنفس المعرف '+testTaskId;await refreshRuntime();}catch{$('test-intake-result').textContent='نتيجة غير مؤكدة؛ المعرف '+testTaskId;}finally{b.disabled=false;}};

const assuranceLabels={running:'جارٍ التنفيذ',complete:'اكتملت المهمة',blocked:'موقوف',pass:'ناجح',fail:'لم يجتز',ready:'جاهز ضمن نطاق التجربة','not-ready':'غير جاهز'};
let assuranceBusy=false,assuranceTimer=null;
const assuranceText=(parent,tag,txt,cls)=>{const el=document.createElement(tag);el.textContent=txt;if(cls)el.className=cls;parent.append(el);return el;};
function renderAssurance(j){
 const root=$('assurance-jobs');
 root.replaceChildren();$('assurance-context').textContent=j.repository+' | '+j.revision.slice(0,12)+' | مراجعة تجريبية فقط، ليست اعتماداً للنشر.';
 const reviewRunning=j.jobs.some(x=>x.kind==='review'&&x.state==='running');
 const codingRunning=j.jobs.some(x=>x.kind==='coding'&&x.state==='running');
 $('assurance-review').disabled=reviewRunning||assuranceBusy;
 const frontendProfiles=j.frontendProfiles||[];
 for(const id of ['react','flutter'])$('frontend-'+id).disabled=!frontendProfiles.includes(id)||codingRunning||assuranceBusy;
 $('frontend-status').textContent=frontendProfiles.length?'المسارات المهيّأة: '+frontendProfiles.join(' · ')+' | التوليد محلي ويعتمد على Ollama.':'لم تُهيَّأ صور فحص React أو Flutter في هذه البيئة.';
 $('assurance-coding').disabled=!j.codingConfigured||codingRunning||assuranceBusy;
 $('assurance-coding').textContent=j.codingConfigured?'شغّل الوكيل البرمجي':'الوكيل البرمجي: البيئة غير مفعّلة';
 $('assurance-coding').title=j.codingConfigured?'نطاق تجريبي ثابت؛ تكاليف النموذج صفر':'الوكيل البرمجي يحتاج تفعيل Docker وOllama محلياً.';
 if(!j.jobs.length)assuranceText(root,'p','لا توجد نتائج بعد. شغّل الفحص من الزر أعلاه.');
 for(const job of j.jobs){
  const a=document.createElement('article');a.className='assurance-job';root.append(a);
  assuranceText(a,'h3',(job.kind==='review'?'مراجعة الجودة والأمان':job.profile==='react'?'مهندس الواجهات · React':job.profile==='flutter'?'مهندس الواجهات · Flutter':'تنفيذ برمجي تجريبي')+' · '+(assuranceLabels[job.state]||job.state));
  assuranceText(a,'small',new Date(job.created).toLocaleString('ar-YE')+' · '+job.id.slice(0,8),'assurance-meta');
  function card(title,record){
   if(!record)return;
   const s=document.createElement('section');s.className='assurance-result';a.append(s);
   const h=assuranceText(s,'strong',title+' · '+(assuranceLabels[record.status]||record.status));
   h.dataset.verdict=record.status;
   if(record.summary)assuranceText(s,'p',record.summary);
   if(Array.isArray(record.checks)){const ul=document.createElement('ul');s.append(ul);
    for(const row of record.checks){
     const item=assuranceText(ul,'li',(assuranceLabels[row.status]||row.status)+' · '+(row.summary||row.id));
     if(Array.isArray(row.findings))for(const finding of row.findings.slice(0,12)){
      assuranceText(item,'small',' '+[finding.path,finding.line,finding.rule||finding.id].filter(v=>v!=null).join(' · '),'assurance-meta');
     }
    }
   }
   if(record.evidenceUrl?.startsWith('https://github.com/overurdream-collab/AI-Software-Factory/actions/runs/')){
    const l=assuranceText(s,'a','دليل الاختبار على GitHub');l.href=record.evidenceUrl;l.target='_blank';l.rel='noopener noreferrer';
   }
  }
  if(job.result?.reason)assuranceText(a,'p',job.result.reason);
  if(job.kind==='review'){
   card('وكيل الجودة',job.result?.qa);card('وكيل الأمان',job.result?.security);
   card('قرار وكيل الإصدار',job.result?.release);card('الإصدار الإنتاجي',job.result?.production);
  }else{
   card(job.profile?'مهندس الواجهات · G':'الوكيل البرمجي',job.result);
   if(job.result?.artifactAvailable){
    const button=assuranceText(a,'button','حمّل الملف للمراجعة','secondary');button.type='button';
    button.onclick=async()=>{
     try{
      const response=await fetch('/api/assurance/artifact?id='+encodeURIComponent(job.id),{headers:{Authorization:'Bearer '+token}});
      if(!response.ok)throw Error('download');
      const href=URL.createObjectURL(await response.blob()),link=document.createElement('a');
      link.download=job.profile==='react'?'StatusBadge.tsx':job.profile==='flutter'?'status_badge.dart':'factory-candidate.patch';link.href=href;link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
     }catch{$('assurance-notice').textContent='تعذّر تنزيل التعديل. تحقّق من رمز الجلسة.';}
    };
   }
  }
 }
 clearTimeout(assuranceTimer);
 if(reviewRunning||codingRunning)assuranceTimer=setTimeout(refreshAssurance,2200);
}
async function refreshAssurance(){
 if(!token){$('assurance-notice').textContent='أدخل رمز المشغّل أولاً.';return;}
 try{
  const {ok,j,status}=await api('/api/assurance');
  if(!ok){$('assurance-review').disabled=true;$('assurance-coding').disabled=true;$('assurance-jobs').replaceChildren();
   $('assurance-notice').textContent=status===401?'الرمز غير صالح أو منتهي.':'لا يمكن قراءة سجل الوكلاء.';return;}
  renderAssurance(j);
 }catch{$('assurance-notice').textContent='تعذر الاتصال. حدّث الحالة للتحقق من المهام المحفوظة.';}
}
async function startAssurance(kind,profile){
 if(assuranceBusy||!token)return;
 assuranceBusy=true;for(const id of ['react','flutter'])$('frontend-'+id).disabled=true;$('assurance-review').disabled=true;$('assurance-coding').disabled=true;
 $('assurance-notice').textContent='جارٍ تسجيل المهمة…';
 try{
  const {ok,j}=await api('/api/assurance',{kind,confirm:'run-approved-profile',...(profile?{profile}:{})});
  $('assurance-notice').textContent=ok?'بدأ التنفيذ. تظهر النتيجة والأدلة هنا.':j.error==='already-running'?'توجد مهمة من النوع نفسه قيد التشغيل.':'المهمة غير متاحة في هذه البيئة.';
 }catch{$('assurance-notice').textContent='الاتصال انقطع؛ تحقّق من سجل المهام قبل إعادة الطلب.';}
 finally{assuranceBusy=false;await refreshAssurance();}
}
$('assurance-review').onclick=()=>startAssurance('review');
$('assurance-coding').onclick=()=>{if(confirm('تشغيل مهمة برمجية تجريبية ثابتة داخل Docker؟ لن تُنشر أي تغييرات.'))void startAssurance('coding');};
$('assurance-refresh').onclick=refreshAssurance;

for(const framework of ['react','flutter'])$('frontend-'+framework).onclick=()=>{if(confirm('تشغيل مسار الواجهات التجريبي في عزل محلي من دون دمج أو نشر؟'))void startAssurance('coding',framework);};

const orderLabels={queued:'محفوظة في الطابور',dispatching:'يُسند للوكيل',running:'الوكيل ينفذ',completed:'اجتازت القبول',failed:'لم تُعتمد',blocked:'متوقفة'};
const roleLabels={operational:'يعمل في النطاق المحدد',preflight:'متطلبات أولية فقط',blocked:'غير متاح',manual:'يدوي من هذه اللوحة'};
let orderBusy=false,orderTimer=null;
function externalProof(parent,url,label){
 if(!url?.startsWith('https://github.com/overurdream-collab/AI-Software-Factory/'))return;
 const a=assuranceText(parent,'a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';
}
async function refreshReadiness(){
 if(!token)return;
 try{
  const {ok,j}=await api('/api/readiness');if(!ok)throw Error('unavailable');
  const box=$('readiness-list');box.replaceChildren();
  $('readiness-state').textContent='آخر تحقق: '+new Date(j.checkedAt).toLocaleString('ar-YE')+' · التشغيل محلي ومحدود بالمسارات المصرح بها.';
  for(const role of j.roles){
   const card=document.createElement('article');card.className='assurance-job';box.append(card);
   assuranceText(card,'h3',role.id+' · '+role.name+' · '+(roleLabels[role.state]||role.state));
   assuranceText(card,'p',role.summary);
   assuranceText(card,'small','المدخل: '+role.inputs+' | دليل الإتمام: '+role.done,'assurance-meta');
   if(role.frameworks)assuranceText(card,'p','صورة React: '+(role.frameworks.react?'موجودة':'غير متحققة')+' · صورة Flutter: '+(role.frameworks.flutter?'موجودة':'غير متحققة'));
   if(role.previous)externalProof(card,role.previous,'دليل سابق');
   if(role.previousReact)externalProof(card,role.previousReact,'تأهيل React');
   if(role.previousFlutter)externalProof(card,role.previousFlutter,'تأهيل Flutter');
  }
 }catch{$('readiness-list').replaceChildren();$('readiness-state').textContent='تعذر التحقق الآن؛ لا تعتمد قراءة سابقة.';}
}
function renderOrders(j){
 const select=$('order-task'),keep=select.value;
 select.replaceChildren(...Object.entries(j.catalog).map(([key,item])=>new Option(item.title+' | '+item.role,key)));
 if(Object.hasOwn(j.catalog,keep))select.value=keep;
 select.disabled=false;$('order-submit').disabled=orderBusy;
 const box=$('order-list');box.replaceChildren();
 if(!j.orders.length)assuranceText(box,'p','لا توجد تكليفات بعد.');
 for(const order of j.orders){
  const card=document.createElement('article');card.className='assurance-job';box.append(card);
  assuranceText(card,'h3',order.title+' · '+(orderLabels[order.state]||order.state));
  assuranceText(card,'small',order.role+' · '+order.id.slice(0,8),'assurance-meta');
  if(order.reason)assuranceText(card,'p',order.reason);
  if(order.evidence?.summary)assuranceText(card,'p',order.evidence.summary);
  const timeline=document.createElement('ul');card.append(timeline);
  for(const e of order.events)assuranceText(timeline,'li',(orderLabels[e.state]||e.state)+' · '+new Date(e.at).toLocaleTimeString('ar-YE'));
  if(order.jobId){
   const detail=assuranceText(card,'a','أدلة الوكيل');detail.href='#assurance';detail.onclick=()=>void refreshAssurance();
  }
 }
 clearTimeout(orderTimer);
 if(j.orders.some(o=>['queued','dispatching','running'].includes(o.state)))orderTimer=setTimeout(refreshOrders,2400);
}
async function refreshOrders(){
 if(!token){$('order-notice').textContent='أدخل رمز المشغّل أولًا.';return;}
 try{const {ok,j,status}=await api('/api/work-orders');if(!ok)throw Error(status===401?'auth':'unavailable');renderOrders(j);}
 catch{$('order-submit').disabled=true;$('order-notice').textContent='تعذر تحميل سجل التكليفات؛ لا تكرر طلبًا غير مؤكد.';}
}
$('order-submit').onclick=async()=>{
 if(orderBusy||!token||!$('order-task').value)return;
 const task=$('order-task').value,k='vhq-pending-order-'+task;
 let id=crypto.randomUUID();
 try{id=sessionStorage.getItem(k)||id;sessionStorage.setItem(k,id);}catch{}
 orderBusy=true;$('order-submit').disabled=true;
 try{
  const {ok,j}=await api('/api/work-orders',{id,task,confirm:'queue-authorized-task'});
  $('order-notice').textContent=ok?'تم تسجيل الطلب '+j.order.id.slice(0,8)+'؛ راقب انتقاله للتنفيذ.':j.error==='capacity'?'الطابور ممتلئ. لم يبدأ طلب جديد.':'رفضت اللوحة التكليف.';
  if(ok)try{sessionStorage.removeItem(k);}catch{}
 }catch{$('order-notice').textContent='النتيجة غير مؤكدة. عند إعادة الضغط يُستخدم نفس معرّف الطلب.';}
 finally{orderBusy=false;await refreshOrders();await refreshAssurance();void refreshReadiness();}
};
$('order-refresh').onclick=()=>{void refreshOrders();void refreshAssurance();void refreshReadiness();};

let managerPending=null,managerTimer=null,managerSending=false;
const managerReasons={
 'manager-unconfigured':'النموذج المحلي للمدير غير مفعّل.',
 'manager-runtime-unavailable':'تعذر تشغيل النموذج المحلي أو مطابقة البصمة.',
 'manager-plan-unverified':'لم يلتزم مخرج المدير بعقد الخطة.',
 'no-approved-execution-profile':'كوّن المدير الخطة. لا يوجد مسار مصرح لتنفيذ هذا التكليف المفتوح، لذلك لم يوزّع العمل فعليًا.',
 'interrupted-reconcile':'انقطع التخطيط؛ لا إعادة تنفيذ غير مؤكدة.',
 'worker-or-proof-blocked':'توقفت مرحلة أو غاب دليل مطابق، فلم يسلّم المدير شيئاً.',
 'worker-or-proof-failed':'فشل عامل أو فحص؛ لا تسليم.',
 'profile-preflight-blocked':'المسار غير مهيأ محليًا: تحقق من نموذج Ollama وصورة Docker المطلوبة.',
 'profile-changed':'تغيّر عقد التنفيذ؛ أُوقف الإسناد.',
 'supervision-deadline':'انتهت مهلة الإشراف؛ لا إسناد جديد.',
 'manager-plan-has-blockers':'أعلن المدير عوائق في خطته، ولم يُسند العمل.'
};
const stageLabels={pending:'بانتظار التبعية',intent:'جارٍ تثبيت الإسناد',waiting:'عند الوكيل',passed:'اجتاز',failed:'فشل',blocked:'موقوف'};
async function managerDownload(id,jobId,filename){
 const r=await fetch('/api/manager/artifact?id='+encodeURIComponent(id)+'&job='+encodeURIComponent(jobId),{headers:{Authorization:'Bearer '+token}});
 if(!r.ok)throw Error('artifact');
 const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');
 a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function refreshManager(){
 if(!token)return;
 try{
  const {ok,j}=await api('/api/manager');if(!ok)throw Error('unavailable');
  const selector=$('manager-profile'),old=selector.value;
  selector.replaceChildren(new Option('تكليف مفتوح · خطة فقط',''),...(j.profiles||[]).map(x=>new Option(x.title,x.id)));
  if([...selector.options].some(x=>x.value===old))selector.value=old;
  $('manager-submit').disabled=managerSending||!j.enabled||j.orders.some(x=>x.state==='planning');
  if(!j.enabled)$('manager-note').textContent='المدير غير مفعّل محليًا. لا يوجد تسليم زائف.';
  const box=$('manager-list');box.replaceChildren();
  for(const row of j.orders){
   const card=document.createElement('article');card.className='assurance-job';box.append(card);
   const label={planning:'المدير يراجع التكليف',supervising:'المدير يشرف على التنفيذ',completed:'سلّم المدير مخرج النطاق المحدد',failed:'لم يُعتمد',blocked:'موقوف'}[row.state]||row.state;
   assuranceText(card,'h3',label+' · '+row.id.slice(0,8));
   if(row.reason)assuranceText(card,'p',managerReasons[row.reason]||('لا يوجد قبول للتنفيذ: '+row.reason));
   if(row.plan)assuranceText(card,'p',row.plan.objective);
   if(row.execution?.steps?.length){
    const list=document.createElement('ul');card.append(list);
    for(const s of row.execution.steps)assuranceText(list,'li',s.role+' · '+s.task+' · '+(stageLabels[s.state]||s.state)+(s.reason?' · '+s.reason:''));
   }else if(row.plan){
    const list=document.createElement('ul');card.append(list);
    for(const j of row.plan.jobs)assuranceText(list,'li',j.role+' · '+j.objective+' | معيار القبول: '+j.acceptance);
   }
   if(row.execution?.receipt){
    for(const item of row.execution.receipt.artifacts){
     const btn=assuranceText(card,'button','تنزيل '+item.filename,'secondary');btn.type='button';
     btn.onclick=()=>managerDownload(row.id,item.workerJobId,item.filename).catch(()=>{$('manager-note').textContent='تعذر تنزيل المخرج؛ تحقق من اتصال اللوحة.';});
    }
   }
  }
  clearTimeout(managerTimer);
  if(j.orders.some(x=>['planning','supervising'].includes(x.state)))managerTimer=setTimeout(refreshManager,2300);
 }catch{$('manager-submit').disabled=true;$('manager-note').textContent='تعذر التحقق من مكتب المدير.';}
}
$('manager-refresh').onclick=refreshManager;
$('manager-submit').onclick=async()=>{
 if(!token||managerSending)return;
 const brief=$('manager-brief').value.trim(),profile=$('manager-profile').value||null;if(!brief)return;
 managerSending=true;$('manager-submit').disabled=true;
 try{
  const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([profile,brief])));
  const key='vhq-manager-'+Array.from(new Uint8Array(d)).map(b=>b.toString(16).padStart(2,'0')).join('');
  let id=managerPending?.key===key?managerPending.id:crypto.randomUUID();
  try{id=sessionStorage.getItem(key)||id;sessionStorage.setItem(key,id);}catch{}
  managerPending={id,key};
  const {ok,j}=await api('/api/manager',{id,brief,...(profile?{profile}:{}),confirm:'send-once-to-manager'});
  $('manager-note').textContent=ok?'سُلّم تكليف واحد للمدير: '+j.order.id.slice(0,8)+' · راقب حالته.':'تعذر التسليم إلى المدير.';
  if(ok){managerPending=null;try{sessionStorage.removeItem(key);}catch{}}
 }catch{$('manager-note').textContent='النتيجة غير مؤكدة؛ أعد المحاولة بنفس التكليف للتحقق من نفس المعرّف.';}
 finally{managerSending=false;await refreshManager();}
};
