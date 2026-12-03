import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

let child, origin, startup;
before(async () => {
 const probe=createServer();
 probe.listen(0,'127.0.0.1'); await once(probe,'listening');
 const {port}=probe.address(); await new Promise((resolve,reject)=>probe.close(e=>e?reject(e):resolve()));
 origin='http://127.0.0.1:'+port;
 child=spawn(process.execPath,[fileURLToPath(new URL('./server.mjs',import.meta.url))],{
  env:{PORT:String(port),HOST:'127.0.0.1'},stdio:'ignore'
 });
 child.on('error',error=>{startup=error;});
 for(let i=0;i<30;i++){
  if(startup||child.exitCode!==null||child.signalCode!==null)break;
  try{await fetch(origin+'/health',{signal:AbortSignal.timeout(250)});return;}catch{await sleep(70);}
 }
 startup??=new Error('Generated app did not start on the assigned port');
});
after(async()=>{
 if(child?.exitCode===null&&child.signalCode===null){
  const exited=once(child,'exit');child.kill('SIGKILL');await exited;
 }
});
async function request(path,options){
 if(startup)throw startup;
 return fetch(origin+path,{...options,signal:AbortSignal.timeout(1500),redirect:'error'});
}
const post=title=>request('/api/tasks',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title})});
test('health endpoint responds',async()=>assert.equal((await request('/health')).status,200));
test('browser page provides an input, creates tasks and loads existing tasks',async()=>{
 const r=await request('/'); assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^text\/html\b/i);
 const html=await r.text();assert.match(html,/<input\b/i);assert.match(html,/<button\b/i);assert.match(html,/\/api\/tasks/);
 const script=html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i)?.[1]??'';
 assert.match(script,/\b(?:async\s+)?function\s+loadTasks\s*\(/);
 assert.match(script,/\bfetch\s*\(\s*['"]\/api\/tasks['"]\s*\)/);
 assert.match(script,/\bloadTasks\s*\(\s*\)\s*;/);
});
test('new session has an empty list',async()=>assert.deepEqual(await (await request('/api/tasks')).json(),[]));
test('invalid title is rejected',async()=>assert.equal((await post('   ')).status,400));
test('malformed JSON and oversized bodies are rejected',async()=>{
 assert.equal((await request('/api/tasks',{method:'POST',headers:{'content-type':'application/json'},body:'{'})).status,400);
 assert.equal((await post('x'.repeat(2048))).status,413);
 assert.deepEqual(await (await request('/api/tasks')).json(),[]);
});
test('tasks can be added and retrieved in order with distinct ids',async()=>{
 const titles=['Pilot '+crypto.randomUUID(),'Pilot '+crypto.randomUUID()];
 for(const title of titles){const r=await post(title);assert.equal(r.status,201);assert.equal((await r.json()).title,title);}
 const r=await request('/api/tasks');assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^application\/json\b/i);
 const list=await r.json();assert.deepEqual(list.map(x=>x.title),titles);
 assert.ok(list.every(x=>x.id!==undefined&&x.id!==null));assert.notEqual(list[0].id,list[1].id);
});
test('unknown route returns 404',async()=>assert.equal((await request('/missing-'+crypto.randomUUID())).status,404));
