import test from 'node:test';
import assert from 'node:assert/strict';
import {observedStreamingTransport} from '../scripts/p3-closeout-live.mjs';
import {ollamaGenerator} from '../src/ollama.mjs';
const url='http://127.0.0.1:11434/api/generate';
const enc=new TextEncoder();
function response(lines) {
 const bytes=enc.encode(lines.join('\n')+'\n');
 // Deliberately split UTF-8/JSON at arbitrary transport boundaries.
 let cursor=0;
 return new Response(new ReadableStream({pull(controller){
  if(cursor>=bytes.length)return controller.close();
  controller.enqueue(bytes.slice(cursor,cursor+=3));
 }}));
}
test('synthetic transport control preserves actual stream bytes through provider',async()=>{
 const source='export const sum=values=>values.reduce((a,b)=>a+b,0); // عربي';
 const text=JSON.stringify({candidate:source});
 const events=[];let released=0;
 const transport=observedStreamingTransport({beforeFirstRequest:async()=>{released++;},emit:async e=>events.push(e),fetchImpl:async(got,opts)=>{
  assert.equal(got,url);assert.equal(JSON.parse(opts.body).stream,true);
  return response([
   JSON.stringify({response:text.slice(0,17),done:false}),
   JSON.stringify({response:text.slice(17),done:false}),
   JSON.stringify({response:'',done:true,eval_count:12,eval_duration:234})
  ]);
 }});
 const generate=ollamaGenerator({fetchImpl:transport,timeoutMs:1000});
 assert.equal(await generate({source:'broken',goal:'repair'}),source);
 assert.equal(released,1);
 assert.deepEqual(events.map(e=>e.kind),['model-request-start','model-first-token','model-request-done']);
 assert.equal(events[1].done,false);assert.equal(events[2].evalCount,12);
 assert.ok(events.every(e=>!JSON.stringify(e).includes('عربي')));
});
for(const [name,parts]of[
 ['missing completion',[{response:'x',done:false}]],
 ['data after completion',[{response:'x',done:false},{response:'',done:true},{response:'evil',done:false}]],
 ['completion without actual token',[{response:'x',done:true}]],
 ['invalid state',[{response:'x',done:'true'}]],
 ['oversized candidate',[{response:'x'.repeat(65537),done:false}]]
])test('synthetic transport rejects '+name,async()=>{
 const events=[];
 const transport=observedStreamingTransport({emit:async e=>events.push(e),fetchImpl:async()=>response(parts.map(x=>JSON.stringify(x)))});
 await assert.rejects(transport(url,{body:JSON.stringify({stream:false}),signal:new AbortController().signal}));
 assert.equal(events.at(-1).kind,'model-request-error');
 assert.equal(events.some(e=>e.kind==='model-request-done'),false);
});
test('synthetic transport does not rewrite a provider HTTP error as success',async()=>{
 const transport=observedStreamingTransport({emit:async()=>{},fetchImpl:async()=>new Response('unavailable',{status:503})});
 assert.equal((await transport(url,{body:JSON.stringify({stream:false}),signal:new AbortController().signal})).status,503);
});
