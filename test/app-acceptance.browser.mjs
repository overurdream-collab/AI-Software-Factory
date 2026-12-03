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

export async function verifyAppBrowser({origin,chromium='/usr/bin/chromium',timeoutMs=20000}){
 const url=new URL(origin);
 assert.ok(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.pathname==='/'&&!url.search&&!url.hash&&!url.username&&!url.password,'loopback app origin required');
 const deadline=Date.now()+timeoutMs;
 const home=await mkdtemp(join(tmpdir(),'factory-app-browser-'));
 let browser,ws,sequence=0,onEvent,blockedForeignRequests=0,rejectedTargets=0;const pending=new Map(),rejectedTargetTypes=Object.create(null);
 const until=async fn=>{let last;while(Date.now()<deadline){try{const result=await fn();if(result)return result;}catch(e){last=e;}await sleep(75);}throw new Error('Browser gate timed out'+(last?': '+last.message:''));};
 const post=async title=>{
  const r=await fetch(new URL('/api/tasks',url),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title}),signal:AbortSignal.timeout(1500)});
  assert.equal(r.status,201);return r.json();
 };
 try{
  const seed='Browser seed '+crypto.randomUUID();await post(seed);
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
  ws=new WebSocket(socket);await once(ws,'open');
  ws.addEventListener('message',({data})=>{
   let frame;try{frame=JSON.parse(String(data));}catch{return;}
   if(!frame.id){onEvent?.(frame);return;}
   const request=pending.get(frame.id);if(!request)return;pending.delete(frame.id);clearTimeout(request.timer);
   frame.error?request.reject(Error(frame.error.message)):request.resolve(frame.result);
  });
  const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
   const id=++sequence;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP call timed out: '+method));},Math.max(1,deadline-Date.now()));
   pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));
  });
  const {targetId}=await call('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
  const command=(method,params)=>call(method,params,sessionId);
  await command('Page.enable');await command('Runtime.enable');
  await command('Network.enable');await command('Network.setBypassServiceWorker',{bypass:true});
  // Candidate pages may contact only the dedicated app proxy. In particular,
  // other loopback services and cloud metadata endpoints are not app resources.
  onEvent=frame=>{
   if(frame.method==='Target.attachedToTarget'){
    const attached=frame.params;
    if(attached.targetInfo.targetId===targetId){call('Runtime.runIfWaitingForDebugger',{},attached.sessionId).catch(()=>{});return;}
    // This bounded one-page app needs no popup, worker, service worker or
    // independent frame target. Close it; the browser-wide exact-origin
    // proxy fence also applies before this asynchronous target event arrives.
    rejectedTargets++;rejectedTargetTypes[attached.targetInfo.type]=(rejectedTargetTypes[attached.targetInfo.type]??0)+1;
    call('Target.closeTarget',{targetId:attached.targetInfo.targetId}).catch(()=>{});
    return;
   }
   if(frame.sessionId!==sessionId||frame.method!=='Fetch.requestPaused')return;
   const {requestId,request}=frame.params;
   let allowed=false;try{const target=new URL(request.url);allowed=target.protocol==='http:'&&target.origin===url.origin;}catch{}
   if(!allowed)blockedForeignRequests++;
   command(allowed?'Fetch.continueRequest':'Fetch.failRequest',{requestId,...(allowed?{}:{errorReason:'BlockedByClient'})}).catch(()=>{});
  };
  await command('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
  const attachPolicy={autoAttach:true,waitForDebuggerOnStart:false,flatten:true,filter:[{type:'browser',exclude:true},{type:'tab',exclude:true},{}]};
  await call('Target.setAutoAttach',attachPolicy);
  await command('Target.setAutoAttach',attachPolicy);
  await call('Browser.setDownloadBehavior',{behavior:'deny'});
  await command('Page.addScriptToEvaluateOnNewDocument',{source:`
   for(const target of [Navigator.prototype,navigator]){
    try{Object.defineProperty(target,'serviceWorker',{value:undefined,writable:false,configurable:false});}catch{}
   }
  `});
  const evaluate=async expression=>{
   const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
   assert.equal(result.exceptionDetails,undefined,'browser JavaScript evaluation failed');return result.result.value;
  };
  const titles=()=>evaluate('[...document.querySelectorAll("li")].map(x=>x.textContent)');
  const count=async title=>(await titles()).filter(x=>x===title).length;
  await command('Page.navigate',{url:url.origin+'/'});
  await until(async()=>await count(seed)===1);
  const created='Browser new '+crypto.randomUUID();
  const click=async title=>evaluate('(()=>{const input=document.querySelector("input");const button=document.querySelector("button");if(!input||!button)throw Error("missing task input/button");input.value='+JSON.stringify(title)+';input.dispatchEvent(new Event("input",{bubbles:true}));button.click();return true;})()');
  await click(created);await until(async()=>await count(created)===1);
  await command('Page.reload',{ignoreCache:true});
  await until(async()=>await count(seed)===1&&await count(created)===1);
  const payload='<img src=x onerror="globalThis.__factoryXss=1">';
  await click(payload);await until(async()=>await count(payload)===1);
  assert.equal(await evaluate('globalThis.__factoryXss===undefined && document.querySelector("li img")==null'),true,'titles must remain text, not executable markup');
  await command('Page.reload',{ignoreCache:true});
  await until(async()=>await count(seed)===1&&await count(created)===1&&await count(payload)===1);
  const response=await fetch(new URL('/api/tasks',url),{signal:AbortSignal.timeout(1500)});assert.equal(response.status,200);
  const saved=await response.json();for(const title of [seed,created,payload])assert.equal(saved.filter(x=>x.title===title).length,1,'one persisted item per browser action');
  return {version:1,kind:'app-browser-acceptance',passed:true,browser:'Chromium',cases:['initial-api-tasks-rendered','browser-addition-saved-once','reload-retains-and-renders-tasks','task-title-markup-remains-text'],total:4,passedCases:4,networkPolicy:{allowedOrigin:url.origin,blockedForeignRequests,rejectedTargets,rejectedTargetTypes}};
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
