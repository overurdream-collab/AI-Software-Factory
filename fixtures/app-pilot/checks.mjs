import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {readFileSync} from 'node:fs';

// F owns assertions and TAP. Never import application code in this process.
// Capture bytes before starting untrusted code: replacing server.mjs or checks.mjs
// from the application cannot replace a later evaluation or these loaded tests.
const candidateSource=readFileSync(new URL('./server.mjs',import.meta.url),'utf8');
assert.ok(Buffer.byteLength(candidateSource)<=65536,'application source size limit');
let child,origin,startup;
before(async()=>{
 const probe=createServer();
 probe.listen(0,'127.0.0.1');await once(probe,'listening');
 const {port}=probe.address();await new Promise((resolve,reject)=>probe.close(e=>e?reject(e):resolve()));
 origin='http://127.0.0.1:'+port;
 child=spawn(process.execPath,['--input-type=module','-e',candidateSource],{
  env:{PORT:String(port),HOST:'127.0.0.1'},stdio:'ignore'
 });
 child.on('error',error=>{startup=error;});
 for(let i=0;i<50;i++){
  if(startup||child.exitCode!==null||child.signalCode!==null)break;
  try{await fetch(origin+'/health',{signal:AbortSignal.timeout(250)});return;}catch{await sleep(70);}
 }
 startup??=new Error('Generated app did not start on the assigned port');
});
after(async()=>{
 if(child?.pid&&child.exitCode===null&&child.signalCode===null){
  const exited=once(child,'exit');child.kill('SIGKILL');await exited;
 }
});
async function request(path,options){
 if(startup)throw startup;
 return fetch(origin+path,{...options,signal:AbortSignal.timeout(1500),redirect:'error'});
}
const rawPost=body=>request('/api/tasks',{method:'POST',headers:{'content-type':'application/json'},body});
const post=title=>rawPost(JSON.stringify({title}));
const list=async()=>{
 const r=await request('/api/tasks');assert.equal(r.status,200);
 assert.match(r.headers.get('content-type')??'',/^application\/json\b/i);
 return r.json();
};
test('health endpoint responds',async()=>assert.equal((await request('/health')).status,200));
test('browser page provides an input, creates tasks and loads existing tasks',async()=>{
 const r=await request('/');assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^text\/html\b/i);
 const html=await r.text();assert.match(html,/<input\b/i);assert.match(html,/<button\b/i);assert.match(html,/\/api\/tasks/);
 const script=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).join('\n');
 assert.match(script,/\b(?:async\s+)?function\s+loadTasks\s*\(/);
 assert.match(script,/\bfetch\s*\(\s*['"]\/api\/tasks['"]\s*\)/);
 assert.match(script,/\bloadTasks\s*\(\s*\)\s*;/);
 assert.match(script,/\.textContent\s*=/,'task titles must be rendered as text');
 // These checks cover wiring only. A separate real-browser gate exercises it.
});
test('new session has an empty list',async()=>assert.deepEqual(await list(),[]));
test('invalid title is rejected without changing state',async()=>{
 for(const value of ['', '   ',null,0,42,false,[],{},['task']])assert.equal((await post(value)).status,400,'invalid title '+JSON.stringify(value));
 for(const body of ['null','[]','{}'])assert.equal((await rawPost(body)).status,400,'invalid body '+body);
 assert.deepEqual(await list(),[]);
});
test('malformed JSON and oversized bodies are rejected without changing state',async()=>{
 assert.equal((await rawPost('{')).status,400);
 for(const title of ['x'.repeat(2048),'🚀'.repeat(300)])assert.equal((await post(title)).status,413,'body limit counts UTF-8 bytes');
 assert.deepEqual(await list(),[]);
 assert.equal((await request('/health')).status,200,'server remains usable after rejected requests');
});
test('tasks can be added and retrieved in order with distinct ids',async()=>{
 const titles=['Pilot '+crypto.randomUUID(),'Pilot '+crypto.randomUUID(),'<img src=x onerror=alert(1)>'];
 for(const title of titles){
  const r=await post(title);assert.equal(r.status,201);assert.match(r.headers.get('content-type')??'',/^application\/json\b/i);
  const item=await r.json();assert.equal(item.title,title);assert.ok(item.id!==undefined&&item.id!==null);
 }
 const items=await list();assert.deepEqual(items.map(x=>x.title),titles);
 assert.equal(new Set(items.map(x=>String(x.id))).size,titles.length,'distinct stable ids');
 assert.deepEqual(await list(),items,'reading does not mutate task data');
});
test('unknown routes and unsupported methods return explicit errors',async()=>{
 assert.equal((await request('/missing-'+crypto.randomUUID())).status,404);
 for(const path of ['/','/health','/api/tasks']){
  const r=await request(path,{method:'PUT'});assert.equal(r.status,405,'unsupported method on '+path);
  const allow=(r.headers.get('allow')??'').split(/\s*,\s*/);assert.ok(allow.includes('GET'),'Allow header on '+path);
  if(path==='/api/tasks')assert.ok(allow.includes('POST'));
 }
 assert.equal((await list()).length,3,'unsupported methods do not mutate data');
});
