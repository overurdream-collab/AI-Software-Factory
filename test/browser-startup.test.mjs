import {EventEmitter} from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import {bootstrappedPage,openDevTools} from './app-acceptance.browser.mjs';

test('browser readiness waits for the real existing blank target',async()=>{
 let polls=0;
 const loaded=await bootstrappedPage(async method=>{
  assert.equal(method,'Target.getTargets');
  polls++;
  return {targetInfos:polls===1?[]:[
   {type:'worker',url:'about:blank',targetId:'worker'},
   {type:'page',url:'about:blank',attached:true,targetId:'owned'},
   {type:'page',url:'about:blank',attached:false,targetId:'fresh'}
  ]};
 },async predicate=>(await predicate())||(await predicate()));
 assert.equal(loaded,'fresh');
 assert.equal(polls,2);
});

test('an ambiguous startup never picks an arbitrary target',async()=>{
 const pages=['first','second'].map(targetId=>({type:'page',url:'about:blank',targetId}));
 await assert.rejects(bootstrappedPage(async()=>({targetInfos:pages}),predicate=>predicate()),/ambiguous/);
});

test('a closed or stalled debugging socket cannot pass startup',async()=>{
 const closed=new EventEmitter();
 const connecting=openDevTools(closed,1000);
 closed.emit('close');
 await assert.rejects(connecting,/closed before opening/);
 const stalled=new EventEmitter();
 const keepAlive=setTimeout(()=>{},100);
 try {await assert.rejects(openDevTools(stalled,10),{name:'AbortError'});}
 finally {clearTimeout(keepAlive);}
});

test('successful debugging socket connection resolves',async()=>{
 const ws=new EventEmitter();
 const opening=openDevTools(ws,1000);
 ws.emit('open');
 await opening;
});
