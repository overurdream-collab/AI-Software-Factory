// Explicit real-browser gate. Not automatically enabled by the component suite.
// Usage: node test/app-acceptance.browser.mjs --origin http://127.0.0.1:PORT
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

// Chrome is launched with exactly one blank page. Attach to that page
// instead of asking the browser to create another target during startup.
export async function bootstrappedPage(call, until){
 return until(async()=>{
  const {targetInfos}=await call('Target.getTargets');
  const blank=targetInfos.filter(t=>t.type==='page'&&t.url==='about:blank'&&!t.attached);
  if(blank.length>1)throw Error('ambiguous Chromium startup target');
  return blank[0]?.targetId;
 });
}

export async function openDevTools(ws, timeoutMs){
 const cleanup=new AbortController();
 const signal=AbortSignal.any([cleanup.signal,AbortSignal.timeout(Math.max(1,timeoutMs))]);
 try {
  return await Promise.race([
   once(ws,'open',{signal}),
   once(ws,'close',{signal}).then(()=>{throw Error('Chromium debugging socket closed before opening');})
  ]);
 } finally {cleanup.abort();}
}

export async function verifyAppBrowser({origin,chromium='/usr/bin/chromium',timeoutMs=20000}){
 const url=new URL(origin);
 assert.ok(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.pathname==='/'&&!url.search&&!url.hash&&!url.username&&!url.password,'loopback app origin required');
 const deadline=Date.now()+timeoutMs;
 const home=await mkdtemp(join(tmpdir(),'factory-app-browser-'));
 let browser,ws,sequence=0,onEvent,blockedForeignRequests=0,observedTargets=0,stage='seed';
 const pending=new Map(),requests=new Map(),observedTargetTypes=Object.create(null),trace=[];
 const note=(event,details={})=>{trace.push({event,...details});if(trace.length>48)trace.shift();};
 const location=value=>{try{const u=new URL(value);return {origin:u.origin,path:['http:','https:'].includes(u.protocol)?u.pathname.slice(0,96):'<non-http>'};}catch{return {origin:'invalid'};}};
 const setStage=value=>{stage=value;note('stage',{stage});};
 const until=async fn=>{let last;while(Date.now()<deadline){try{const result=await fn();if(result)return result;}catch(e){last=e;}await sleep(75);}throw new Error('Browser gate timed out'+(last?': '+last.message:''));};
 const post=async title=>{
  const r=await fetch(new URL('/api/tasks',url),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title}),signal:AbortSignal.timeout(1500)});
  assert.equal(r.status,201);return r.json();
 };
 try{
  const seed='Browser seed '+crypto.randomUUID();await post(seed);
  setStage('launch');
  browser=spawn(chromium,['--headless=new','--no-sandbox','--disable-gpu','--no-first-run','--disable-background-networking',
   '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>;'+url.host,
   '--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--webrtc-ip-handling-policy=disable_non_proxied_udp',
   '--remote-debugging-port=0','--user-data-dir='+home,'about:blank'],{stdio:'ignore',detached:true,env:{PATH:process.env.PATH,HOME:home}});
  let startup;browser.on('error',e=>{startup=e;});
  const socket=await until(async()=>{
   if(startup)throw startup;if(browser.exitCode!==null)throw Error('Chromium exited');
   const [port,path]= (await readFile(join(home,'DevToolsActivePort'),'utf8')).trim().split('\n');
   return 'ws://127.0.0.1:'+port+path;
  });
  setStage('connect-cdp');
  ws=new WebSocket(socket);await openDevTools(ws,deadline-Date.now());
  ws.addEventListener('message',({data})=>{
   let frame;try{frame=JSON.parse(String(data));}catch{return;}
   if(!frame.id){onEvent?.(frame);return;}
   const request=pending.get(frame.id);if(!request)return;pending.delete(frame.id);clearTimeout(request.timer);
   if(frame.error)note('cdp-error',{method:request.method});
   frame.error?request.reject(Error(frame.error.message)):request.resolve(frame.result);
  });
  const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
   const id=++sequence;const timer=setTimeout(()=>{pending.delete(id);note('cdp-timeout',{method,stage});reject(Error('CDP call timed out: '+method));},Math.max(1,deadline-Date.now()));
   pending.set(id,{resolve,reject,timer,method});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));
  });
  const targetId=await bootstrappedPage(call,until);
  const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
  note('app-target',{targetId,sessionId});
  const command=(method,params)=>call(method,params,sessionId);
  await command('Page.enable');await command('Runtime.enable');
  await command('Network.enable');await command('Network.setBypassServiceWorker',{bypass:true});
  // The browser-wide proxy permits exactly the app host and port. Observe
  // network failures; do not pause renderer requests with Fetch interception.
  // A single app CDP session avoids Chrome-version-dependent auto-attach races.
  onEvent=frame=>{
   if(frame.method==='Target.targetCreated'){
    const target=frame.params.targetInfo;
    if(target.targetId===targetId||['browser','tab'].includes(target.type))return;
    observedTargets++;observedTargetTypes[target.type]=(observedTargetTypes[target.type]??0)+1;
    note('extra-target',{type:target.type,targetId:target.targetId,...location(target.url)});
    return;
   }
   if(frame.sessionId!==sessionId)return;
   if(frame.method==='Network.requestWillBeSent'){
    const {requestId,request}=frame.params;
    const target=location(request.url);requests.set(requestId,target);
    if(requests.size>256)requests.delete(requests.keys().next().value);
    note('request',target);
   }else if(frame.method==='Network.loadingFailed'){
    const {requestId,errorText}=frame.params,target=requests.get(requestId);
    if(target&&target.origin!==url.origin&&errorText==='net::ERR_PROXY_CONNECTION_FAILED')blockedForeignRequests++;
    note('network-failed',{...target,reason:String(errorText).slice(0,64)});requests.delete(requestId);
   }else if(frame.method==='Network.loadingFinished')requests.delete(frame.params.requestId);
  };
  await call('Target.setDiscoverTargets',{discover:true});
  await call('Browser.setDownloadBehavior',{behavior:'deny'});
  await command('Page.addScriptToEvaluateOnNewDocument',{source:`
   for(const target of [Navigator.prototype,navigator]){
    try{Object.defineProperty(target,'serviceWorker',{value:undefined,writable:false,configurable:false});}catch{}
   }
  `});
  const evaluate=async (expression,{userGesture=false}={})=>{
   const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture});
   assert.equal(result.exceptionDetails,undefined,'browser JavaScript evaluation failed');return result.result.value;
  };
  const titles=()=>evaluate('[...document.querySelectorAll("li")].map(x=>x.textContent)');
  const count=async title=>(await titles()).filter(x=>x===title).length;
  setStage('initial-navigation');
  await command('Page.navigate',{url:url.origin+'/'});
  setStage('initial-render');
  await until(async()=>await count(seed)===1);
  const created='Browser new '+crypto.randomUUID();
  const click=async title=>evaluate('(()=>{const input=document.querySelector("input");const button=document.querySelector("button");if(!input||!button)throw Error("missing task input/button");input.value='+JSON.stringify(title)+';input.dispatchEvent(new Event("input",{bubbles:true}));button.click();return true;})()',{userGesture:true});
  setStage('browser-add');
  await click(created);await until(async()=>await count(created)===1);
  setStage('reload');
  await command('Page.reload',{ignoreCache:true});
  await until(async()=>await count(seed)===1&&await count(created)===1);
  const payload='<img src=x onerror="globalThis.__factoryXss=1">';
  setStage('markup-title');
  await click(payload);await until(async()=>await count(payload)===1);
  assert.equal(await evaluate('globalThis.__factoryXss===undefined && document.querySelector("li img")==null'),true,'titles must remain text, not executable markup');
  await command('Page.reload',{ignoreCache:true});
  await until(async()=>await count(seed)===1&&await count(created)===1&&await count(payload)===1);
  setStage('verify-saved-items');
  const response=await fetch(new URL('/api/tasks',url),{signal:AbortSignal.timeout(1500)});assert.equal(response.status,200);
  const saved=await response.json();for(const title of [seed,created,payload])assert.equal(saved.filter(x=>x.title===title).length,1,'one persisted item per browser action');
  return {version:1,kind:'app-browser-acceptance',passed:true,browser:'Chromium',cases:['initial-api-tasks-rendered','browser-addition-saved-once','reload-retains-and-renders-tasks','task-title-markup-remains-text'],total:4,passedCases:4,networkPolicy:{allowedOrigin:url.origin,blockedForeignRequests,observedTargets,observedTargetTypes}};
 }catch(error){
  const diagnostics={stage,trace,pendingMethods:[...pending.values()].map(x=>x.method).slice(0,8)};
  // Bounded metadata only: never page HTML, task titles, bodies, query strings,
  // headers, candidate stdout or credentials. Keep CI failures actionable.
  throw new Error('Browser acceptance failed: '+JSON.stringify(diagnostics),{cause:error});
 }finally{
  for(const request of pending.values()){clearTimeout(request.timer);request.reject(Error('Browser closed'));}pending.clear();
  ws?.close();
  if(browser?.pid){
   const exited=browser.exitCode===null&&browser.signalCode===null?once(browser,'exit'):null;
   try{process.kill(-browser.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}
   if(exited)await exited;
  }
  await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
}
if(process.argv[1]===fileURLToPath(import.meta.url)&&process.argv.includes('--origin')){
 try{const result=await verifyAppBrowser({origin:process.argv[process.argv.indexOf('--origin')+1]});console.log(JSON.stringify(result));}
 catch{console.error(JSON.stringify({version:1,kind:'app-browser-acceptance',passed:false,error:'Real-browser application acceptance failed'}));process.exitCode=1;}
}
