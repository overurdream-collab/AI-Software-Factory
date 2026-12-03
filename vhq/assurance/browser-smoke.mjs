import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';

const work=await mkdtemp(join(tmpdir(),'vhq-browser-'));
const port=18887;
const child=spawn(process.execPath,['vhq/start-dashboard.mjs'],{
 stdio:['ignore','pipe','pipe'],env:{...process.env,VHQ_DB:join(work,'registry.sqlite'),
  VHQ_ASSURANCE_DB:join(work,'assurance.sqlite'),VHQ_PORT:String(port),VHQ_CODING_PILOT:'0'}
});
const childExited=once(child,'exit');
let browser;
try{
 const token=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Dashboard did not start')),8000);
  let boot='';
  const onData=chunk=>{boot+=chunk;const found=/Local operator token .*?: ([a-f0-9]{64})/.exec(boot);
   if(found){clearTimeout(timer);child.stdout.off('data',onData);resolve(found[1]);}
  };
  child.stdout.on('data',onData);
  child.once('error',e=>{clearTimeout(timer);reject(e);});
  child.once('exit',code=>{clearTimeout(timer);reject(Error('Dashboard exited '+code));});
 });
 browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome'});
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const jsErrors=[];page.on('pageerror',e=>jsErrors.push(e.message));
 await page.goto('http://127.0.0.1:'+port+'/#assurance');
 const signIn=async()=>{await page.locator('#token').fill(token);await page.locator('#connect').click();};
 await signIn();
 await page.locator('#assurance-review:enabled').waitFor();
 assert.ok(await page.locator('#assurance-coding').isDisabled());
 await page.locator('#assurance-review').click();
 await page.locator('#assurance-jobs .assurance-result').first().waitFor({timeout:25000});
 const statuses=await page.locator('#assurance-jobs [data-verdict]').allTextContents();
 assert.equal(statuses.length,4);
 assert.match(statuses[0],/الجودة.*ناجح/);
 assert.match(statuses[1],/الأمان.*ناجح/);
 assert.match(statuses[2],/غير جاهز/);
 assert.match(statuses[3],/موقوف/);
 const dimensions=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
 assert.ok(dimensions[0]<=dimensions[1]+2,'mobile layout must not overflow');
 assert.deepEqual(jsErrors,[]);
 await page.reload();
 await signIn();
 await page.locator('#assurance-jobs .assurance-result').first().waitFor();
 assert.deepEqual(await page.locator('#assurance-jobs [data-verdict]').allTextContents(),statuses);
 console.log('390px Chromium: bearer login, review action, real QA + static review + release verdict, retained job after reload.');
}finally{
 await browser?.close();
 if(child.exitCode===null)child.kill('SIGTERM');
 await childExited.catch(()=>{});
 await rm(work,{recursive:true,force:true});
}
