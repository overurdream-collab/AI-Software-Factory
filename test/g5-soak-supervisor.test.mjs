import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {supervise} from '../scripts/g5-soak-supervisor.mjs';

function fixture(source){
 const root=mkdtempSync(join(tmpdir(),'g5-supervisor-')),repo=join(root,'source'),state=join(root,'state');mkdirSync(repo);
 writeFileSync(join(repo,'cycle.mjs'),source);
 const git=args=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 git(['init','-q']);git(['add','.']);git(['-c','user.name=Supervisor Test','-c','user.email=supervisor@example.invalid','commit','-qm','Explicit synthetic supervisor fixture']);
 const commandFile=join(root,'command.json');
 writeFileSync(commandFile,JSON.stringify({version:1,mode:'repair-review-reconcile-existing-prs',sourceCommit:git(['rev-parse','HEAD']).trim(),cwd:repo,argv:[process.execPath,join(repo,'cycle.mjs'),'{cycleDir}']}));
 return {root,repo,state,commandFile,cleanup:()=>rmSync(root,{recursive:true,force:true})};
}
const success=`import {writeFileSync} from 'node:fs';await new Promise(r=>setTimeout(r,50));writeFileSync(process.argv[2]+'/result.json',JSON.stringify({passed:true,mode:'repair-review-reconcile-existing-prs'}));`;
test('real short supervisor run records actual cycles and never claims 24-hour acceptance',async()=>{
 const f=fixture(success);
 try{
  // Child startup also competes with real model inference in the integration
  // suite. Keep the deadline real but allow both requested cycles to start.
  const durationMs=3000;
  const r=await supervise({stateRoot:f.state,commandFile:f.commandFile,durationMs,intervalMs:120,maxCycles:2,graceMs:100,heartbeatMs:100,pollMs:10});
  assert.equal(r.completed,true);assert.equal(r.stopReason,'deadline');assert.equal(r.successfulCycles,2);assert.equal(r.cycles.length,2);
  assert.equal(r.passed,false);assert.equal(r.passedContinuous24Hours,false);assert.equal(r.newGitHubDeliveryVerified,false);
  assert.ok(r.activeElapsedMs>=durationMs);assert.ok(r.actualWallElapsedMs>=durationMs);assert.equal(existsSync(join(f.state,'supervisor.lock')),false);
 }finally{f.cleanup();}
});

test('deadline kills a real noncooperative cycle process group after TERM grace',async()=>{
 const f=fixture(`import{writeFileSync}from'node:fs';process.on('SIGTERM',()=>{});writeFileSync(process.argv[2]+'/started',String(process.pid));setInterval(()=>{},1000);`);
 try{
  const r=await supervise({stateRoot:f.state,commandFile:f.commandFile,durationMs:350,intervalMs:1000,maxCycles:1,graceMs:60,heartbeatMs:100,pollMs:10});
  assert.equal(r.cycles[0].signal,'SIGKILL');assert.equal(r.cycles[0].status,'stopped');assert.equal(r.passedContinuous24Hours,false);
  const pid=Number(readFileSync(join(f.state,'cycles/001/started'),'utf8'));assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
 }finally{f.cleanup();}
});

test('descendants left behind by an exited cycle are stopped and the cycle is not accepted',async()=>{
 const f=fixture(`import{spawn}from'node:child_process';import{writeFileSync}from'node:fs';const p=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{stdio:'ignore'});writeFileSync(process.argv[2]+'/descendant',String(p.pid));writeFileSync(process.argv[2]+'/result.json',JSON.stringify({passed:true,mode:'repair-review-reconcile-existing-prs'}));await new Promise(r=>setTimeout(r,80));p.unref();`);
 try{
  const r=await supervise({stateRoot:f.state,commandFile:f.commandFile,durationMs:550,intervalMs:1000,maxCycles:1,graceMs:60,heartbeatMs:100,pollMs:10});
  assert.equal(r.cycles[0].passed,false);assert.equal(r.cycles[0].status,'cycle-descendants-remained');assert.equal(r.cycles[0].orphanedDescendantsStopped,true);
  const pid=Number(readFileSync(join(f.state,'cycles/001/descendant'),'utf8'));
  if(existsSync('/proc/'+pid+'/stat'))assert.equal(readFileSync('/proc/'+pid+'/stat','utf8').split(') ')[1].split(' ')[0],'Z');
  else assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
 }finally{f.cleanup();}
});

test('operator STOP prevents further cycles and shuts down an active owned cycle',async()=>{
 const f=fixture(`import{writeFileSync}from'node:fs';writeFileSync(process.argv[2]+'/started','yes');setInterval(()=>{},1000);`);
 try{
  const running=supervise({stateRoot:f.state,commandFile:f.commandFile,durationMs:5000,intervalMs:200,maxCycles:10,graceMs:100,heartbeatMs:100,pollMs:10});
  const until=Date.now()+3000;while(!existsSync(join(f.state,'cycles/001/started'))&&Date.now()<until)await delay(10);
  assert.equal(existsSync(join(f.state,'cycles/001/started')),true);writeFileSync(join(f.state,'STOP'),'operator stop');
  const r=await running;assert.equal(r.stopReason,'operator-stop');assert.equal(r.completed,false);assert.equal(r.cycles.length,1);assert.equal(r.passedContinuous24Hours,false);
 }finally{f.cleanup();}
});

test('an active exact-identity supervisor lock rejects a competing controller',async()=>{
 const f=fixture(success);
 try{
  const first=supervise({stateRoot:f.state,commandFile:f.commandFile,durationMs:500,intervalMs:1000,maxCycles:1,graceMs:100,heartbeatMs:100,pollMs:10});
  await assert.rejects(supervise({stateRoot:f.state,commandFile:f.commandFile,durationMs:500,intervalMs:1000,maxCycles:1,graceMs:100,heartbeatMs:100,pollMs:10}),/already active/);
  await first;
 }finally{f.cleanup();}
});

test('whole-supervisor loss is recorded as a continuity interruption on resume',async()=>{
 const f=fixture(success);let child,done;
 try{
  const script=resolve(new URL('../scripts/g5-soak-supervisor.mjs',import.meta.url).pathname);
  child=spawn(process.execPath,[script,'--state',f.state,'--command-file',f.commandFile,'--duration-seconds','1','--interval-seconds','10','--max-cycles','1','--grace-seconds','0.05'],{stdio:['ignore','ignore','inherit']});
  done=new Promise((res,rej)=>{child.once('error',rej);child.once('exit',(code,signal)=>res({code,signal}));});
  const until=Date.now()+3000;while(!existsSync(join(f.state,'manifest.json'))&&Date.now()<until)await delay(10);
  assert.equal(existsSync(join(f.state,'manifest.json')),true);
  await delay(150);assert.ok(child.kill('SIGKILL'));assert.equal((await done).signal,'SIGKILL');
  const r=await supervise({stateRoot:f.state,commandFile:f.commandFile,durationMs:1000,intervalMs:10000,maxCycles:1,graceMs:50,heartbeatMs:100,pollMs:10});
  assert.equal(r.interruptions.length,1);assert.equal(r.interruptions[0].continuityVerified,false);assert.equal(r.segments.length,2);assert.equal(r.passedContinuous24Hours,false);
 }finally{if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await done;}f.cleanup();}
});

test('dirty source and arbitrary command environments fail before any cycle starts',async()=>{
 const f=fixture(success);
 try{
  writeFileSync(join(f.repo,'untracked.mjs'),'untrusted change');
  await assert.rejects(supervise({stateRoot:f.state,commandFile:f.commandFile,durationMs:500,intervalMs:1000,maxCycles:1}),/source checkout must be clean/);
  rmSync(join(f.repo,'untracked.mjs'));
  const c=JSON.parse(readFileSync(f.commandFile));c.env={TOKEN:'synthetic'};writeFileSync(f.commandFile,JSON.stringify(c));
  await assert.rejects(supervise({stateRoot:f.state,commandFile:f.commandFile,durationMs:500,intervalMs:1000,maxCycles:1}),/environment overrides/);
  assert.equal(existsSync(join(f.state,'cycles')),false);
 }finally{f.cleanup();}
});
