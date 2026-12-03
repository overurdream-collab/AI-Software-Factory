import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const profile=process.argv[2];
const files={
 'react-proof':['StatusBadge.tsx'],'flutter-proof':['status_badge.dart'],'build-proof':['factory-candidate.patch'],
 'multi-proof':['StatusBadge.tsx','status_badge.dart','factory-candidate.patch']
 }[profile];
assert.ok(files);
const work=await mkdtemp(join(tmpdir(),'vhq-manager-browser-'));
const port=18894,child=spawn(process.execPath,['vhq/start-dashboard.mjs'],{
 stdio:['ignore','pipe','pipe'],env:{...process.env,VHQ_MANAGER_LOCAL:'1',VHQ_MANAGER_DB:join(work,'manager.sqlite'),
 VHQ_DB:join(work,'registry.sqlite'),VHQ_ORDERS_DB:join(work,'orders.sqlite'),VHQ_ASSURANCE_DB:join(work,'assurance.sqlite'),VHQ_PORT:String(port)}
});
const exited=once(child,'exit');
let browser;
try{
 const token=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('dashboard-start-timeout')),8000);let boot='';
  const onData=chunk=>{boot+=chunk;const m=/Local operator token .*?: ([a-f0-9]{64})/.exec(boot);if(m){clearTimeout(timer);child.stdout.off('data',onData);resolve(m[1]);}};
  child.stdout.on('data',onData);
  child.once('exit',code=>{clearTimeout(timer);reject(Error('dashboard-start-exit '+code));});
  child.once('error',e=>{clearTimeout(timer);reject(e);});
 });
 browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome'});
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const signIn=async()=>{await page.locator('#token').fill(token);await page.locator('#connect').click();};
 const origin='http://127.0.0.1:'+port;
 await page.goto(origin+'/#manager-inbox');await signIn();
 await page.locator('#manager-submit:enabled').waitFor();await page.locator('#manager-profile').selectOption(profile);
 const brief='Qualify the selected approved pilot. Produce '+files.join(', ')+' using the trusted workers and independently verify the file, inspect it defensively, and deliver only for local review. Do not publish or merge.';
 await page.locator('#manager-brief').fill(brief);await page.locator('#manager-submit').click();
 await page.locator('#manager-list .assurance-job').first().waitFor();
 const h={authorization:'Bearer '+token};
 const requests=async path=>{
  const r=await page.request.get(origin+path,{headers:h});assert.equal(r.status(),200);return r.json();
 };
 const snapshot=await requests('/api/manager');assert.equal(snapshot.orders.length,1);const id=snapshot.orders[0].id;
 const duplicate=await page.request.post(origin+'/api/manager',{headers:h,data:{id,brief,profile,confirm:'send-once-to-manager'}});
 assert.equal(duplicate.status(),200);assert.equal((await duplicate.json()).duplicate,true);
 const orderURL='/api/manager/order?id='+id;
 let order;
 for(let n=0;n<460;n++){
  order=await requests(orderURL);
  if(['completed','failed','blocked'].includes(order.state))break;
  await new Promise(resolve=>setTimeout(resolve,1700));
 }
 console.log('manager state',JSON.stringify({id,profile,state:order?.state,attempts:order?.attempts,reason:order?.reason,execution:order?.execution}));
 assert.equal(order.state,'completed');
 const work=(await requests('/api/work-orders')).orders;
 assert.equal(work.length,files.length);assert.ok(work.every(x=>x.state==='completed'));
 const stages=order.execution.steps, workers=stages.filter(x=>['B','G'].includes(x.role));
 assert.equal(workers.length,files.length);
 assert.deepEqual(work.map(x=>x.id).sort(),workers.map(x=>x.orderId).sort());
 assert.deepEqual(stages.filter(x=>!['B','G'].includes(x.role)).map(x=>[x.role,x.state]),[['S','passed'],['F','passed'],['C','passed']]);
 const {receipt}=order.execution;
 assert.equal(receipt.method,'local-download');assert.equal(receipt.published,false);assert.equal(receipt.merged,false);
 assert.deepEqual(receipt.artifacts.map(i=>i.filename).sort(),[...files].sort());
 for(const item of receipt.artifacts){
  const download=await page.request.get(origin+'/api/manager/artifact?id='+id+'&job='+item.workerJobId,{headers:h});
  assert.equal(download.status(),200);
  assert.equal(createHash('sha256').update(await download.body()).digest('hex'),item.sha256);
 }
 await page.reload();await signIn();await page.locator('#manager-list .assurance-job').first().waitFor();
 assert.equal((await requests(orderURL)).state,'completed');assert.deepEqual(errors,[]);
 console.log('manager-browser verified',profile,'one manager order, real model plan, real worker, security, F gate, verified C local delivery and UI reload');
}finally{
 await browser?.close();
 if(child.exitCode===null)child.kill('SIGTERM');
 await exited.catch(()=>{});
 await rm(work,{recursive:true,force:true});
}
