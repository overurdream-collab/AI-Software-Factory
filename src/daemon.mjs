import {runRound} from './parallel.mjs';
import {setTimeout as sleep} from 'node:timers/promises';

// Host owns adapter configuration. No implicit network or paid provider.
export async function runDaemon({store,workers,reconcile,signal,maxParallel=2,
 idleMs=1000,maxBackoffMs=30000,clock=Date.now,onProgress=()=>{},deliver,
 deadlineMs,maxTasks=1000,stopRequested=async()=>false}){
 if(typeof reconcile!=='function'||typeof onProgress!=='function'||!signal||
 !Number.isSafeInteger(idleMs)||idleMs<1||!Number.isSafeInteger(maxBackoffMs)||maxBackoffMs<idleMs||
 deliver!==undefined&&typeof deliver!=='function'||typeof stopRequested!=='function'||
 !Number.isSafeInteger(maxTasks)||maxTasks<1||
 deadlineMs!==undefined&&(!Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>7*86400000))throw Error('invalid daemon configuration');
 const controller=new AbortController();
 const active=AbortSignal.any([signal,controller.signal]);
 const startedAt=clock(),started=performance.now();
 let reason='signal',timer;
 if(deadlineMs!==undefined)timer=setTimeout(()=>{reason='deadline';controller.abort(Error('runtime deadline reached'));},deadlineMs);
 let delay=idleMs, rounds=0;
 try{while(!active.aborted){
  if(await stopRequested()){reason='operator-stop';break;}
  const progress=async()=>typeof store?.transact==='function'?store.transact(s=>({
   tasks:s.tasks.length,accepted:s.tasks.filter(t=>t.state==='accepted').length,
   blocked:s.tasks.filter(t=>t.state==='blocked').length,
   executionAttempts:(s.attempts??[]).filter(a=>a.phase==='execution').length,
   passedReviews:(s.attempts??[]).filter(a=>a.phase==='review'&&a.state==='passed').length,
   delivered:(s.deliveries??[]).filter(d=>d.state==='delivered').length,
   pendingDeliveries:(s.deliveries??[]).filter(d=>d.state!=='delivered').length,
   registeredContainers:(s.resources??[]).filter(r=>r.cleanedAt===undefined).length,
   registeredWorkspaces:(s.workspaceRegistry??[]).filter(r=>r.cleanedAt===undefined).length
  })):null;
  const before=await progress();
  if(before&&before.tasks>maxTasks){reason='task-budget';controller.abort(Error('task budget exceeded'));break;}
  let results,deliveryResults=[];
  try{
   await reconcile();
   if(active.aborted)break;
   results=await runRound({store,workers,maxParallel,signal:active});
   if(deliver&&!active.aborted){
    deliveryResults=await deliver({store,signal:active});
    if(!Array.isArray(deliveryResults)||deliveryResults.some(x=>!x||!['delivered','pending','blocked','idle','error'].includes(x.state)))throw Error('invalid delivery round');
   }
   const errors=[...results,...deliveryResults].some(x=>x.state==='error'||x.state==='execution-error');
   delay=errors?Math.min(maxBackoffMs,delay*2):idleMs;
  }catch{
   delay=Math.min(maxBackoffMs,delay*2);
   results=[{state:'error'}];
  }
  await onProgress({round:++rounds,at:clock(),startedAt,elapsedMs:Math.floor(performance.now()-started),
   states:results.map(x=>x.state),deliveryStates:deliveryResults.map(x=>x.state),progress:await progress(),delay});
  try{await sleep(delay,undefined,{signal:active});}catch(e){if(!active.aborted)throw e;}
 }}finally{clearTimeout(timer);}
 return {rounds,stopped:true,reason,startedAt,finishedAt:clock(),elapsedMs:Math.floor(performance.now()-started)};
}
