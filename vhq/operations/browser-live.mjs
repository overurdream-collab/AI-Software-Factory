import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';

const mode=process.argv[2],wanted={review:'review-pilot',react:'react-component',flutter:'flutter-component',build:'build-pilot'}[mode];
assert.ok(wanted);
const work=await mkdtemp(join(tmpdir(),'vhq-ops-browser-'));
const port=18888,child=spawn(process.execPath,['vhq/start-dashboard.mjs'],{
 stdio:['ignore','pipe','pipe'],env:{...process.env,VHQ_DB:join(work,'registry.sqlite'),VHQ_ORDERS_DB:join(work,'orders.sqlite'),
 VHQ_ASSURANCE_DB:join(work,'assurance.sqlite'),VHQ_PORT:String(port)}
});
const exited=once(child,'exit');
let browser;
try{
 const token=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('dashboard-start-timeout')),8000);
  let boot='';
  const onData=chunk=>{boot+=chunk;const m=/Local operator token .*?: ([a-f0-9]{64})/.exec(boot);
   if(m){clearTimeout(timer);child.stdout.off('data',onData);resolve(m[1]);}
  };
  child.stdout.on('data',onData);
  child.once('exit',code=>{clearTimeout(timer);reject(Error('dashboard-start-exit '+code));});
  child.once('error',e=>{clearTimeout(timer);reject(e);});
 });
 browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome'});
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const jsErrors=[];page.on('pageerror',e=>jsErrors.push(e.message));
 const signIn=async()=>{await page.locator('#token').fill(token);await page.locator('#connect').click();};
 const origin='http://127.0.0.1:'+port;
 await page.goto(origin+'/#work-orders');await signIn();
 await page.locator('#order-task:enabled').waitFor();await page.locator('#order-task').selectOption(wanted);
 await page.locator('#order-submit').click();
 await page.locator('#order-list .assurance-job').first().waitFor();
 const api=async path=>{
  const r=await page.request.get(origin+path,{headers:{authorization:'Bearer '+token}});
  assert.equal(r.status(),200);return r.json();
 };
 let order;
 for(let n=0;n<350;n++){
  [order]= (await api('/api/work-orders')).orders;
  if(order&&['completed','failed','blocked'].includes(order.state))break;
  await new Promise(resolve=>setTimeout(resolve,1800));
 }
 assert.ok(order);
 console.log('work order',JSON.stringify(order));
 assert.equal(order.task,wanted);
 for(const phase of ['queued','dispatching','running'])assert.ok(order.events.some(e=>e.state===phase),phase);
 if(mode==='review'){
  assert.equal(order.state,'failed');assert.equal(order.evidence.verdict,'not-ready');
  assert.equal(order.evidence.qa,'pass');assert.equal(order.evidence.security,'pass');
 }else{
  assert.equal(order.state,'completed');assert.equal(order.evidence.verdict,'pass');assert.equal(order.evidence.artifactAvailable,true);
  const w=await page.request.get(origin+'/api/assurance/artifact?id='+order.jobId,{headers:{authorization:'Bearer '+token}});
  assert.equal(w.status(),200);assert.ok((await w.body()).byteLength>20);
 }
 // Re-read from a new document; this exercises the operator-facing durable record.
 const confirmedId=order.id;
 await page.reload();await signIn();
 await page.locator('#order-list .assurance-job').first().waitFor();
 const after=await api('/api/work-orders');
 assert.equal(after.orders[0].id,confirmedId);
 assert.equal(after.orders[0].state,order.state);
 const dimensions=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
 assert.ok(dimensions[0]<=dimensions[1]+2);
 assert.deepEqual(jsErrors,[]);
 console.log(mode+': mobile dashboard submission, actual worker handoff, evidence and reload verified.');
}finally{
 await browser?.close();
 if(child.exitCode===null)child.kill('SIGTERM');
 await exited.catch(()=>{});
 await rm(work,{recursive:true,force:true});
}
