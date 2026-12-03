import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,renameSync,mkdirSync,openSync,closeSync,rmSync,existsSync,lstatSync,readdirSync,appendFileSync,realpathSync} from 'node:fs';
import {resolve,join,sep,isAbsolute,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const sha=x=>createHash('sha256').update(x).digest('hex');
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const boot=()=>readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim();
function processIdentity(pid){
 try{const raw=readFileSync('/proc/'+pid+'/stat','utf8'),parts=raw.slice(raw.lastIndexOf(')')+2).split(' ');return {pid:Number(pid),bootId:boot(),startTicks:parts[19],group:Number(parts[2]),session:Number(parts[3]),state:parts[0]};}
 catch(e){if(e.code==='ENOENT'||e.code==='ESRCH')return null;throw e;}
}
const same=(a,b)=>a&&b&&a.pid===b.pid&&a.bootId===b.bootId&&a.startTicks===b.startTicks;
function ownedGroupMembers(identity){
 assert.ok(identity?.pid&&identity.bootId===boot(),'cycle boot identity changed');
 const members=readdirSync('/proc').filter(x=>/^[0-9]+$/.test(x)).map(processIdentity).filter(p=>p&&p.group===identity.pid&&p.state!=='Z');
 for(const p of members)assert.ok(p.session===identity.pid&&BigInt(p.startTicks)>=BigInt(identity.startTicks),'cycle group identity changed');
 const leader=members.find(p=>p.pid===identity.pid);if(leader)assert.ok(same(identity,leader),'cycle leader identity changed');
 return members;
}
const atomic=(path,value)=>{const temp=path+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx',flush:true});renameSync(temp,path);};
function bytesBelow(path){
 try{
  const st=lstatSync(path);if(!st.isDirectory()||st.isSymbolicLink())return st.size;
  return readdirSync(path).reduce((n,name)=>n+bytesBelow(join(path,name)),0);
 }catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')return 0;throw e;}
}
function validateCommand(path){
 const raw=readFileSync(path),c=JSON.parse(raw);
 assert.equal(c.version,1);assert.equal(c.mode,'repair-review-reconcile-existing-prs');
 assert.match(c.sourceCommit,/^[a-f0-9]{40}$/);assert.ok(isAbsolute(c.cwd)&&realpathSync(c.cwd)===c.cwd);
 assert.ok(Array.isArray(c.argv)&&c.argv.length>=2&&c.argv.every(x=>typeof x==='string'&&!x.includes('\0')));
 assert.ok(isAbsolute(c.argv[0])&&isAbsolute(c.argv[1]));
 assert.equal(c.argv.filter(x=>x==='{cycleDir}').length,1,'exactly one cycle directory placeholder required');
 assert.ok(c.argv.every(x=>x==='{cycleDir}'||!x.includes('{cycleDir}')),'placeholder must be a whole argument');
 assert.equal(c.env,undefined,'credentials and arbitrary environment overrides do not belong in the command file');
 const git=args=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd:c.cwd,encoding:'utf8',timeout:10000});
 assert.equal(git(['rev-parse','HEAD']).trim(),c.sourceCommit,'source checkout moved');
 assert.equal(git(['status','--porcelain']).trim(),'','source checkout must be clean');
 const script=realpathSync(c.argv[1]);assert.ok(script.startsWith(c.cwd+sep),'cycle entrypoint must be inside trusted source checkout');
 git(['ls-files','--error-unmatch','--',relative(c.cwd,script)]);
 return {command:c,fingerprint:sha(raw),entrySha256:sha(readFileSync(script))};
}

export async function supervise({stateRoot,commandFile,durationMs,intervalMs,maxCycles,graceMs=15000,heartbeatMs=60000,pollMs=100}){
 for(const [key,n] of Object.entries({durationMs,intervalMs,maxCycles,graceMs,heartbeatMs,pollMs}))assert.ok(Number.isSafeInteger(n)&&n>0,'invalid '+key);
 assert.ok(durationMs<=7*86400000&&maxCycles<=168&&graceMs<=60000&&heartbeatMs<=60000);
 const {command,fingerprint,entrySha256}=validateCommand(resolve(commandFile));
 const root=resolve(stateRoot);assert.ok(root!==command.cwd&&!root.startsWith(command.cwd+sep),'state must stay outside source checkout');
 mkdirSync(root,{recursive:true,mode:0o700});assert.equal(realpathSync(root),root,'state root must be canonical');
 const paths={manifest:join(root,'manifest.json'),result:join(root,'result.json'),lock:join(root,'supervisor.lock'),journal:join(root,'journal.jsonl'),stop:join(root,'STOP')};
 const identity=processIdentity(process.pid);assert.ok(identity,'Linux process identity is required');
 const nonce=randomUUID();
 if(existsSync(paths.lock)){
  const previous=read(paths.lock),actual=processIdentity(previous.pid);
  if(same(previous,actual)&&actual.state!=='Z')throw Error('a supervisor with this exact identity is already active');
  if(previous.bootId===boot()&&actual&&actual.state!=='Z')throw Error('lock process identity changed; operator reconciliation required');
  renameSync(paths.lock,join(root,'stale-lock-'+randomUUID()+'.json'));
 }
 const lock=openSync(paths.lock,'wx',0o600);writeFileSync(lock,JSON.stringify({...identity,nonce})+'\n',{flush:true});closeSync(lock);
 let manifest,child,childDone,stopReason,lastPersist=0,persistError;
 const startedMono=performance.now(),startedWall=Date.now();
 const signal=()=>{stopReason='signal';};
 process.once('SIGTERM',signal);process.once('SIGINT',signal);
 const live=()=>manifest.activeCycle;
 const persist=(event,force=false)=>{
  const now=Date.now(),mono=performance.now();
  const segment=manifest.segments.at(-1);segment.activeElapsedMs=Math.floor(mono-startedMono);segment.lastHeartbeatAt=new Date(now).toISOString();
  manifest.activeElapsedMs=manifest.previousActiveElapsedMs+segment.activeElapsedMs;
  manifest.lastHeartbeatAt=segment.lastHeartbeatAt;manifest.owner={...identity,nonce};
  if(!force&&mono-lastPersist<heartbeatMs)return;
  if(existsSync(paths.journal)&&lstatSync(paths.journal).size>8*1024*1024)throw Error('supervisor journal budget exceeded');
  if(bytesBelow(root)>256*1024*1024)throw Error('trial state disk budget exceeded');
  atomic(paths.manifest,manifest);
  appendFileSync(paths.journal,JSON.stringify({event,at:manifest.lastHeartbeatAt,activeElapsedMs:manifest.activeElapsedMs,cycle:live()?.index??null,completed:manifest.cycles.length})+'\n',{mode:0o600});lastPersist=mono;
 };
 async function stopOwnedCycle(){
  if(!child)return;
  await stopGroup(live().identity);await childDone;
 }
 async function stopGroup(identity){
  if(!ownedGroupMembers(identity).length)return;
  process.kill(-identity.pid,'SIGTERM');
  const end=performance.now()+graceMs;
  while(ownedGroupMembers(identity).length&&performance.now()<end)await delay(Math.min(20,graceMs));
  if(ownedGroupMembers(identity).length)process.kill(-identity.pid,'SIGKILL');
 }
 try{
  if(existsSync(paths.manifest)){
   manifest=read(paths.manifest);
   assert.equal(manifest.version,1);assert.equal(manifest.commandFingerprint,fingerprint,'resume configuration changed');assert.equal(manifest.entrySha256,entrySha256,'resume entrypoint changed');
   for(const [k,v] of Object.entries({durationMs,intervalMs,maxCycles,graceMs}))assert.equal(manifest.settings[k],v,'resume settings changed');
   assert.equal(manifest.state,'running','completed trial requires a new state directory');
   const gapMs=Math.max(0,startedWall-Date.parse(manifest.lastHeartbeatAt));
   manifest.interruptions.push({kind:'supervisor-restart',at:new Date(startedWall).toISOString(),gapSinceLastHeartbeatMs:gapMs,continuityVerified:false});
   if(manifest.activeCycle){
    const previous=manifest.activeCycle;
    // A different boot proves the prior local group is gone; on this boot,
    // verified same-session descendants are cleaned even after the leader died.
    if(previous.identity?.bootId===boot())await stopGroup(previous.identity);
    manifest.cycles.push({...previous,passed:false,status:'interrupted',finishedAt:new Date().toISOString()});delete manifest.activeCycle;
   }
   manifest.previousActiveElapsedMs=manifest.activeElapsedMs;
  }else manifest={version:1,kind:'g5-current-environment-trial',state:'running',mode:command.mode,sourceCommit:command.sourceCommit,commandFingerprint:fingerprint,entrySha256,
   startedAt:new Date(startedWall).toISOString(),deadlineAt:new Date(startedWall+durationMs).toISOString(),settings:{durationMs,intervalMs,maxCycles,graceMs},segments:[],cycles:[],interruptions:[],previousActiveElapsedMs:0,activeElapsedMs:0};
  manifest.segments.push({bootId:identity.bootId,supervisorPid:process.pid,startedAt:new Date(startedWall).toISOString(),activeElapsedMs:0});persist('started',true);
  const remainingMs=Math.max(0,Math.min(durationMs-manifest.previousActiveElapsedMs,Date.parse(manifest.deadlineAt)-startedWall));
  let nextCycleAt=startedMono;
  while(!stopReason&&performance.now()-startedMono<remainingMs){
   if(existsSync(paths.stop)){stopReason='operator-stop';break;}
   if(!child&&manifest.cycles.length<maxCycles&&performance.now()>=nextCycleAt){
    const current=validateCommand(resolve(commandFile));
    assert.equal(current.fingerprint,fingerprint,'trial command changed during the run');
    assert.equal(current.entrySha256,entrySha256,'trial entrypoint changed during the run');
    const index=manifest.cycles.length+1,dir=join(root,'cycles',String(index).padStart(3,'0'));
    mkdirSync(dir,{recursive:true,mode:0o700});
    const out=openSync(join(dir,'supervisor.stdout.log'),'ax',0o600),err=openSync(join(dir,'supervisor.stderr.log'),'ax',0o600);
    try{child=spawn(command.argv[0],command.argv.slice(1).map(x=>x==='{cycleDir}'?dir:x),{cwd:command.cwd,detached:true,stdio:['ignore',out,err],env:process.env});}
    finally{closeSync(out);closeSync(err);}
    childDone=new Promise((res,rej)=>{child.once('error',rej);child.once('exit',(code,signal)=>res({code,signal}));});
    const childIdentity=processIdentity(child.pid);assert.ok(childIdentity&&childIdentity.group===child.pid,'cycle process group could not be verified');
    manifest.activeCycle={index,directory:dir,identity:childIdentity,startedAt:new Date().toISOString()};persist('cycle-started',true);
    nextCycleAt=performance.now()+intervalMs;
   }
   if(child){
    const dir=live().directory;
    if(['supervisor.stdout.log','supervisor.stderr.log'].some(file=>lstatSync(join(dir,file)).size>1024*1024)){stopReason='cycle-log-budget';break;}
    if(child.exitCode!==null||child.signalCode!==null){
     const exited=await childDone;let result;
     try{result=read(join(dir,'result.json'));}catch{}
     const descendants=ownedGroupMembers(live().identity).length;
     if(descendants)await stopGroup(live().identity);
     const passed=exited.code===0&&result?.passed===true&&result.mode===command.mode&&!descendants;
     manifest.cycles.push({...live(),finishedAt:new Date().toISOString(),...exited,passed,status:descendants?'cycle-descendants-remained':passed?'passed':result?.status??'failed',orphanedDescendantsStopped:descendants>0,resultSha256:existsSync(join(dir,'result.json'))?sha(readFileSync(join(dir,'result.json'))):null});
     delete manifest.activeCycle;child=undefined;childDone=undefined;persist('cycle-finished',true);
    }
   }
   persist('heartbeat');await delay(Math.min(pollMs,Math.max(1,remainingMs-(performance.now()-startedMono))));
  }
  stopReason??='deadline';
  if(child){await stopOwnedCycle();const result=await childDone;manifest.cycles.push({...live(),...result,finishedAt:new Date().toISOString(),passed:false,status:'stopped'});delete manifest.activeCycle;child=undefined;}
  manifest.state='stopped';manifest.stopReason=stopReason;manifest.finishedAt=new Date().toISOString();persist('stopped',true);
  const required=Math.min(maxCycles,Math.ceil(durationMs/intervalMs));
  const passedContinuous24Hours=durationMs>=86400000&&manifest.activeElapsedMs>=86400000&&manifest.interruptions.length===0&&stopReason==='deadline'&&manifest.cycles.length>=required&&manifest.cycles.every(c=>c.passed);
  const result={...manifest,passed:passedContinuous24Hours,passedContinuous24Hours,completed:stopReason==='deadline',
   actualWallElapsedMs:Date.now()-Date.parse(manifest.startedAt),successfulCycles:manifest.cycles.filter(c=>c.passed).length,
   newPullRequestsCreated:0,newGitHubDeliveryVerified:false,scope:'Measured repair/review and read-only reconciliation of existing PRs in this current environment; not a permanent host or new-PR delivery certification.'};
  atomic(paths.result,result);return result;
 }catch(error){
  persistError=error;
  if(child)try{await stopOwnedCycle();}catch{}
  if(manifest){manifest.state='failed';manifest.failure=error.name;manifest.finishedAt=new Date().toISOString();atomic(paths.manifest,manifest);atomic(paths.result,{...manifest,passed:false,passedContinuous24Hours:false});}
  throw error;
 }finally{
  process.off('SIGTERM',signal);process.off('SIGINT',signal);
  try{const owner=read(paths.lock);if(owner.nonce===nonce)rmSync(paths.lock);}catch(e){if(!persistError&&e.code!=='ENOENT')throw e;}
 }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=Object.fromEntries(Array.from({length:(process.argv.length-2)/2},(_,i)=>[process.argv[2+i*2],process.argv[3+i*2]]));
 const result=await supervise({stateRoot:args['--state'],commandFile:args['--command-file'],durationMs:Number(args['--duration-seconds'])*1000,intervalMs:Number(args['--interval-seconds'])*1000,maxCycles:Number(args['--max-cycles']),graceMs:Number(args['--grace-seconds']??15)*1000});
 console.log(JSON.stringify({state:result.state,stopReason:result.stopReason,successfulCycles:result.successfulCycles,passedContinuous24Hours:result.passedContinuous24Hours}));
}
