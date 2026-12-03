import {createServer} from 'node:http';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {verifyAppBrowser} from './app-acceptance.browser.mjs';
import test from 'node:test';
import {existsSync} from 'node:fs';
const chromium=process.env.CHROMIUM_EXECUTABLE??['/usr/bin/chromium','/usr/bin/google-chrome','/usr/bin/chromium-browser'].find(existsSync);
test('real Chromium denies foreign-origin fetch, frame, popup and worker traffic', {timeout:65000,skip:chromium?false:'Chromium is required for this explicit browser isolation gate'},async()=>{
let forbiddenRequests=0;
const forbidden=createServer((req,res)=>{forbiddenRequests++;res.end('outside');});forbidden.listen(0,'127.0.0.1');await once(forbidden,'listening');
const forbiddenOrigin='http://127.0.0.1:'+forbidden.address().port;
// Negative control: the foreign receiver really is reachable; a blocked
// receiver/firewall must not make the browser policy look successful.
assert.equal((await fetch(forbiddenOrigin+'/control')).status,200);assert.equal(forbiddenRequests,1);forbiddenRequests=0;
const tasks=[];
const server=createServer(async(req,res)=>{
 if(req.url==='/api/tasks'){
  res.setHeader('content-type','application/json');
  if(req.method==='POST'){let body='';for await(const chunk of req)body+=chunk;const {title}=JSON.parse(body);const task={id:tasks.length+1,title};tasks.push(task);res.writeHead(201);res.end(JSON.stringify(task));return;}
  res.end(JSON.stringify(tasks));return;
 }
 res.setHeader('content-type','text/html');res.end(`<html><body><input><button>Add</button><ul></ul><script>
 fetch(${JSON.stringify(forbiddenOrigin+'/forbidden')}).catch(()=>{});
 try{new Worker(URL.createObjectURL(new Blob(['fetch('+JSON.stringify(${JSON.stringify(forbiddenOrigin+'/worker')})+').catch(()=>{})'],{type:'text/javascript'})));}catch{}
 const frame=document.createElement('iframe');frame.src=${JSON.stringify(forbiddenOrigin+'/frame')};document.body.appendChild(frame);

 async function loadTasks(){const rows=await(await fetch('/api/tasks')).json();const ul=document.querySelector('ul');ul.textContent='';for(const row of rows){const li=document.createElement('li');li.textContent=row.title;ul.appendChild(li);}}
 document.querySelector('button').onclick=async()=>{window.open(${JSON.stringify(forbiddenOrigin+'/popup')},'_blank');await fetch('/api/tasks',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:document.querySelector('input').value})});await loadTasks();};loadTasks();
 </script></body></html>`);
});server.listen(0,'127.0.0.1');await once(server,'listening');
try{const result=await verifyAppBrowser({origin:'http://127.0.0.1:'+server.address().port,chromium,timeoutMs:50000});assert.equal(result.passedCases,4);assert.ok(result.networkPolicy.blockedForeignRequests>0);assert.ok(result.networkPolicy.observedTargetTypes.worker>0,'worker attack actually started');assert.ok(result.networkPolicy.observedTargetTypes.page>0,'popup attack actually started');assert.equal(forbiddenRequests,0);}
finally{server.closeAllConnections();forbidden.closeAllConnections();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>forbidden.close(r))]);}

});
