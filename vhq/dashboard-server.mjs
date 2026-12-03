import {readRuntime} from './runtime-monitor.mjs';
import {readAgentActivity} from './agent-activity.mjs';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {timingSafeEqual} from 'node:crypto';
import {runOpenRouterPilot} from './openrouter-pilot.mjs';
import {inspectProviders,recommendInspection} from './provider-manager.mjs';
import {getDeepSeekBalance} from './deepseek-direct.mjs';
import {runPilot} from './opencode-pilot.mjs';
import {prepareInteraction} from './interaction.mjs';
const html=readFileSync(new URL('./dashboard.html',import.meta.url));
export function createDashboard({registry,repository,token,expiresAt,clock=Date.now,pilotEnabled=false,pilotRunner=runPilot,modelLister=null,probeModel=null,deepseekBalance=getDeepSeekBalance,providerInspector=inspectProviders,routerPilot=runOpenRouterPilot,agentActivity=readAgentActivity,runtimeReader=readRuntime,testIntake=null,assurance=null,workOrders=null,readiness=null,manager=null}){
 if(typeof token!=='string'||token.length<32||!Number.isSafeInteger(expiresAt))throw Error('operator token and expiry required');
 const authorized=req=>{const a=Buffer.from(req.headers.authorization||'');const b=Buffer.from('Bearer '+token);return a.length===b.length&&timingSafeEqual(a,b)&&clock()<expiresAt;};
 let routerAttempted=false;
 const grant=action=>({action,repository,expiresAt});
 return createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
  try{
   if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(html);}
   if(req.method==='GET'&&['/dashboard.js','/dashboard.css'].includes(req.url)){res.writeHead(200,{'Content-Type':req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8'});return res.end(readFileSync(new URL('.'+req.url,import.meta.url)));}
   if(!authorized(req))return send(401,{error:'unauthorized'});
   if(req.method==='GET'&&req.url.startsWith('/api/manager/artifact?')){
    const params=new URL(req.url,'http://localhost').searchParams;
    const artifact=manager?.download(params.get('id'),params.get('job'));
    if(!artifact)return send(404,{error:'manager-artifact-unverified'});
    res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':'attachment; filename="'+artifact.filename+'"'});
    return res.end(artifact.contents);
   }
   if(req.method==='GET'&&req.url.startsWith('/api/manager/order?')){
    const id=new URL(req.url,'http://localhost').searchParams.get('id');
    const x=id?manager?.get(id):null;
    return x?send(200,x):send(404,{error:'manager-order-not-found'});
   }
   if(req.method==='GET'&&req.url==='/api/manager')return manager?send(200,manager.snapshot()):send(503,{error:'manager-unconfigured'});
   if(req.method==='POST'&&req.url==='/api/manager/revise'){
    if(!manager)return send(503,{error:'manager-unconfigured'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'json-required'});
    let n=0;const parts=[];for await(const c of req){n+=c.length;if(n>1024)return send(413,{error:'too-large'});parts.push(c);}
    let body;try{body=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{return send(400,{error:'invalid-json'});}
    if(!body||Object.keys(body).some(k=>!['id','confirm'].includes(k))||body.confirm!=='revise-same-manager-order')return send(400,{error:'manager-revision-input'});
    const r=manager.revise(body.id);
    return send(r.error?409:202,r);
   }
   if(req.method==='POST'&&req.url==='/api/manager'){
    if(!manager)return send(503,{error:'manager-unconfigured'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'json-required'});
    let n=0;const parts=[];for await(const c of req){n+=c.length;if(n>24000)return send(413,{error:'too-large'});parts.push(c);}
    let body;try{body=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{return send(400,{error:'invalid-json'});}
    if(!body||Object.keys(body).some(k=>!['id','brief','confirm','profile'].includes(k))||body.confirm!=='send-once-to-manager')
     return send(400,{error:'manager-input-required'});
    const r=manager.submit(body.id,body.brief,body.profile??null);
    return send(r.error?(r.error==='invalid-manager-order'?400:409):r.duplicate?200:202,r);
   }
   if(req.method==='GET'&&req.url==='/api/readiness')return readiness?send(200,await readiness()):send(503,{error:'readiness-unconfigured'});
   if(req.method==='GET'&&req.url==='/api/work-orders')return workOrders?send(200,workOrders.snapshot()):send(503,{error:'queue-unconfigured'});
   if(req.method==='POST'&&req.url==='/api/work-orders'){
    if(!workOrders)return send(503,{error:'queue-unconfigured'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'json-required'});
    let n=0;const parts=[];for await(const c of req){n+=c.length;if(n>1024)return send(413,{error:'too-large'});parts.push(c);}
    let body;try{body=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{return send(400,{error:'invalid-json'});}
    if(!body||Object.keys(body).some(k=>!['id','task','confirm'].includes(k))||body.confirm!=='queue-authorized-task')
     return send(400,{error:'approved-task-required'});
    const r=workOrders.submit(body.id,body.task);
    return send(r.error?(r.error==='invalid-order'?400:409):r.duplicate?200:202,r);
   }
   if(req.method==='GET'&&req.url==='/api/assurance')return assurance?send(200,assurance.snapshot()):send(503,{error:'assurance-unconfigured'});
   if(req.method==='GET'&&req.url.startsWith('/api/assurance/artifact?')){
    const id=new URL(req.url,'http://localhost').searchParams.get('id');
    const patch=assurance?.artifact?.(id);
    if(patch==null)return send(404,{error:'artifact-not-found'});
    res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':'attachment; filename="'+patch.filename+'"'});
    return res.end(patch.contents);
   }
   if(req.method==='POST'&&req.url==='/api/assurance'){
    if(!assurance)return send(503,{error:'assurance-unconfigured'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'json-required'});
    let size=0;const parts=[];
    for await(const chunk of req){size+=chunk.length;if(size>1024)return send(413,{error:'too-large'});parts.push(chunk);}
    let body;
    try{body=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{return send(400,{error:'invalid-json'});}
    if(!body||Object.keys(body).some(k=>!['kind','confirm','profile'].includes(k))||body.confirm!=='run-approved-profile'||!['coding','review'].includes(body.kind)||('profile' in body&&(body.kind!=='coding'||!['react','flutter'].includes(body.profile))))
     return send(400,{error:'approved-profile-required'});
    const result=assurance.start(body.kind,body.profile??null);
    return send(result.error?409:202,result);
   }
   if(req.method==='GET'&&req.url==='/api/status')return send(200,{repository,testIntakeEnabled:!!testIntake,additionalBudget:0,providers:pilotEnabled?'opencode-pilot-enabled':'not-connected',assignments:registry.list({grant:grant('read'),repository,now:clock()}).map(a=>({...a,pilot:registry.pilotStatus(a.id)}))});
   if(req.method==='POST'&&req.url==='/api/openrouter/pilot'){
    if(req.headers['content-type']!=='application/json')return send(415,{error:'json required'});
    let size=0,parts=[];for await(const c of req){size+=c.length;if(size>2048)return send(413,{error:'too large'});parts.push(c);}
    const b=JSON.parse(Buffer.concat(parts).toString());
    if(b?.confirm!=='single-free-synthetic-pilot'||typeof b.modelID!=='string'||!b.modelID.endsWith(':free'))return send(400,{error:'explicit free pilot confirmation required'});
    if(routerAttempted)return send(409,{error:'one attempt per server session; reconcile before restart'});
    routerAttempted=true;
    try{return send(200,{state:'pilot-verified',evidence:await routerPilot(b.modelID)});}catch(e){return send(502,{state:'blocked-reconcile',error:/^(router-http-[0-9]{3}|router-response-limit|router-response-unverified|router-cost-unverified|free-account-or-model-unverified|free-model-required|candidate outside allowed grammar|acceptance failed)$/.test(e.message)?e.message:e.name==='TimeoutError'?'timeout-ambiguous':'pilot-unverified'});}
   }
   if(req.method==='GET'&&req.url==='/api/runtime')return send(200,await runtimeReader());
   if(req.method==='GET'&&req.url==='/api/agents/activity')return send(200,await agentActivity());
   if(req.method==='GET'&&req.url==='/api/providers'){
    const providers=await providerInspector();return send(200,{providers,recommendedForInspection:recommendInspection(providers),additionalBudget:0,generationEnabled:false});
   }
   if(req.method==='GET'&&req.url==='/api/deepseek/balance'){
    try{return send(200,await deepseekBalance());}catch(e){return send(503,{state:'balance-unavailable',generationEnabled:false,error:/^balance-(invalid|http-[0-9]{3})$/.test(e.message)?e.message:e.name==='TimeoutError'?'balance-timeout':'balance-unreachable'});}
   }
   if(req.method==='GET'&&req.url.startsWith('/api/models?')){
    if(!modelLister)return send(503,{error:'catalog unavailable'});
    const kind=new URL(req.url,'http://localhost').searchParams.get('kind');
    if(!['coding','analysis','review'].includes(kind))return send(400,{error:'invalid kind'});
    try{return send(200,await modelLister(kind));}catch(e){return send(503,{error:/^http-(auth-missing|status-[0-9]{3}|response-limit)$/.test(e.message)?e.message:e.name==='TimeoutError'?'catalog-timeout':'catalog-unreachable'});}
   }
   if(req.method==='POST'&&req.url==='/api/model-probe'){
    if(!pilotEnabled||!probeModel||!modelLister)return send(403,{error:'probe disabled'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'json required'});
    let n=0,parts=[];for await(const c of req){n+=c.length;if(n>2048)return send(413,{error:'too large'});parts.push(c);}
    const b=JSON.parse(Buffer.concat(parts).toString());
    if(b?.confirm!=='single-free-probe'||typeof b.modelID!=='string')return send(400,{error:'confirm probe'});
    const catalog=await modelLister('coding');
    if(!catalog.models.some(m=>m.id===b.modelID))return send(409,{error:'model not free'});
    try{return send(200,await probeModel(b.modelID));}catch{return send(409,{error:'probe busy'});}
   }
   if(req.method==='POST'&&req.url==='/api/pilot'){
    if(!pilotEnabled)return send(403,{error:'pilot disabled'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'json required'});
    let n=0,parts=[];for await(const c of req){n+=c.length;if(n>2048)return send(413,{error:'too large'});parts.push(c);}
    const b=JSON.parse(Buffer.concat(parts).toString());
    if(typeof b?.id!=='string'||b.confirm!=='synthetic-addition-only')return send(400,{error:'explicit pilot confirmation required'});
    if(modelLister){
     if(typeof b.modelID!=='string')return send(400,{error:'select model'});
     const catalog=await modelLister('coding');
     if(!catalog.models.some(m=>m.id===b.modelID&&m.availability==='verified-response'))return send(409,{error:'model unavailable or not free'});
    }
    if(!registry.claimPilot({id:b.id,grant:grant('submit'),repository,now:clock()}))return send(409,{error:'already attempted; reconcile manually'});
    try{const evidence=await pilotRunner(b.modelID);registry.finishPilot(b.id,'pilot-verified',evidence,clock());return send(200,{state:'pilot-verified',evidence});}
    catch(e){const allowed=['timeout-ambiguous','output-limit-ambiguous','launch-failed','provider-failed','invalid output','invalid provider event','provider error','unexpected tool use','candidate outside allowed grammar','acceptance failed'];const reason=e?.name==='TimeoutError'?'timeout-ambiguous':(allowed.includes(e?.message)||/^http-(?:auth-missing|health-version|price-not-zero|tool-catalog|session-policy|message-unverified|response-limit|status-[0-9]{3})$/.test(e?.message))?e.message:'unknown-pilot-error';registry.finishPilot(b.id,'blocked-reconcile',{reason},clock());console.error('VHQ pilot:',reason);return send(502,{state:'blocked-reconcile',error:reason});}
   }
   if(req.method==='POST'&&req.url==='/api/test-intake'){
    if(!testIntake)return send(403,{error:'isolated intake disabled'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'json required'});
    let size=0,parts=[];for await(const c of req){size+=c.length;if(size>16384)return send(413,{error:'too large'});parts.push(c);}
    let b;try{b=JSON.parse(Buffer.concat(parts).toString());}catch{return send(400,{error:'invalid json'});}
    if(!b||Object.keys(b).some(k=>!['id','confirm'].includes(k))||b.confirm!=='isolated-synthetic-task'||typeof b.id!=='string'||!/^vhq-test-[a-f0-9-]{36}$/.test(b.id))return send(400,{error:'explicit isolated task required'});
    try{return send(200,{...await testIntake({id:b.id,goal:'Synthetic dashboard intake verification'}),database:'factory_test_db',testOnly:true});}catch{return send(409,{error:'intake rejected or outcome uncertain; reconcile same id'});}
   }
   if(req.method==='POST'&&req.url==='/api/intake'){
    if(req.headers['content-type']!=='application/json')return send(415,{error:'json required'});
    let size=0,parts=[];for await(const c of req){size+=c.length;if(size>16384)return send(413,{error:'too large'});parts.push(c);}
    let b;try{b=JSON.parse(Buffer.concat(parts).toString());}catch{return send(400,{error:'invalid json'});}
    if(!b||typeof b!=='object')return send(400,{error:'invalid input'});
    const input=prepareInteraction({channel:b.channel,text:b.text,confirmedDigest:b.confirmedDigest});
    if(input.state!=='confirmed-input')return send(400,input);
    const result=registry.submit({projectId:b.projectId,request:{id:b.id,repository,goal:input.text,kind:b.kind,complexity:b.complexity,sensitivity:'public',paid:false,production:false},grant:grant('submit'),routes:[],now:clock()});
    return send(result.state==='denied'?403:200,result);
   }
   return send(404,{error:'not found'});
  }catch{return send(400,{error:'request rejected'});}
 });
}
