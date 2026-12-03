import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,lstat,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {reserveReview} from '../src/review-lease.mjs';
import {reconcileWorkspaces} from '../src/workspace-registry.mjs';
import {createRepositoryArtifactVerifier} from '../scripts/acceptance.mjs';

const source='fixtures/app-pilot/server.mjs';
const imageDigest='sha256:'+'a'.repeat(64);
const hash=x=>createHash('sha256').update(x).digest('hex');
const git=(cwd,args)=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd,encoding:'utf8',env:{PATH:process.env.PATH,HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
const tap='TAP version 13\n'+Array.from({length:7},(_,i)=>'ok '+(i+1)+' - explicit fixed runner control').join('\n')+'\n1..7\n# tests 7\n# pass 7\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
// This fault test exercises real Git, SQLite, process death and workspace fencing.
// The explicitly substituted runner is not evidence of Docker or app correctness.
async function fixture(fn){
 const dir=await mkdtemp(join(tmpdir(),'app-F-recovery-'));
 let child;
 try{
  const repo=join(dir,'repo'),root=join(dir,'work'),logs=join(dir,'logs'),database=join(dir,'state.sqlite');
  await mkdir(join(repo,'fixtures/app-pilot'),{recursive:true});await mkdir(root);
  git(repo,['init','-q']);await writeFile(join(repo,source),'export const version = 0;\n');
  git(repo,['add','.']);git(repo,['-c','user.name=QA','-c','user.email=qa@example.invalid','commit','-qm','base']);
  const baseCommit=git(repo,['rev-parse','HEAD']).trim();
  await writeFile(join(repo,source),'export const version = 1;\n');git(repo,['add','.']);
  const patch=git(repo,['diff','--cached','--binary','--no-ext-diff','--no-textconv',baseCommit,'--']);
  const artifact={version:2,kind:'repository-patch',taskId:'app-recovery',attemptId:'attempt-control',repository:'owner/pilot',baseCommit,patch,patchSha256:hash(patch),candidateTree:git(repo,['write-tree']).trim(),changedPaths:[source]};
  git(repo,['reset','--hard',baseCommit]);
  const spec={version:1,id:artifact.taskId,role:'dev',goal:'qualified app',deps:[],repository:artifact.repository,baseCommit,allowedPaths:[source],testPlanId:'task-app-v1',limits:{maxPatchBytes:65536}};
  const now=Date.now();let lease;
  const store=new SQLiteStore(database);
  await store.transact(state=>{
   state.tasks.push({id:spec.id,role:'dev',state:'review',worker:'B',attempts:1,attemptId:artifact.attemptId,artifact:JSON.stringify(artifact)});
   state.specs={[spec.id]:spec};
   lease=reserveReview(state,'dev','app-independent-F',now,60000,spec.id,3);
  });store.close();
  const args={spec,artifact,repositoryPath:repo,root,attemptId:artifact.attemptId,leaseToken:lease.reviewToken,owner:'app-independent-F',imageDigest,runnerLimits:{timeoutMs:1000,memoryMb:128,cpus:1,pids:32,maxOutputBytes:65536},logRoot:logs};
  const info={dir,root,database,args,lease,now,setChild:p=>{child=p;}};
  await fn(info);
 }finally{
  if(child&&child.exitCode===null&&child.signalCode===null){const exit=once(child,'exit');child.kill('SIGKILL');await exit;}
  await rm(dir,{recursive:true,force:true});
 }
}
function fixedRunner(){return async run=>({runtime:'docker',imageDigest,commands:[{...run.commands[0],stdout:tap,stderr:'',exitCode:0}]});}
test('app F SIGKILL leaves a registered stage, preserves live ownership, then reaps after expiry and re-verifies the same artifact',()=>fixture(async({dir,root,database,args,lease,now,setChild})=>{
 const ready=join(dir,'ready.json'),input=join(dir,'input.json');
 await writeFile(input,JSON.stringify({args,database,ready}));
 const verifier=pathToFileURL(join(process.cwd(),'scripts/acceptance.mjs')).href;
 const sqlite=pathToFileURL(join(process.cwd(),'src/sqlite-store.mjs')).href;
 const childCode=`import {readFile,writeFile} from 'node:fs/promises';
 import {SQLiteStore} from ${JSON.stringify(sqlite)};
 import {createRepositoryArtifactVerifier} from ${JSON.stringify(verifier)};
 const {args,database,ready}=JSON.parse(await readFile(process.argv[1],'utf8'));
 const store=new SQLiteStore(database);
 await createRepositoryArtifactVerifier({runnerFactory:()=>async run=>{
  await writeFile(ready,JSON.stringify({workspace:run.workspace}));
  await new Promise(()=>setInterval(()=>{},1000));
 }})({...args,store});`;
 const env={...process.env};delete env.NODE_TEST_CONTEXT;delete env.NODE_TEST_REPORTER;delete env.NODE_TEST_REPORTER_DESTINATION;
 const child=spawn(process.execPath,['--input-type=module','-e',childCode,input],{env,stdio:['ignore','ignore','pipe']});setChild(child);
 let errors='';child.stderr.on('data',c=>{errors+=c;});
 let stage;
 for(let i=0;i<200;i++){
  try{stage=JSON.parse(await readFile(ready,'utf8')).workspace;break;}catch(e){if(e.code!=='ENOENT')throw e;}
  if(child.exitCode!==null)throw Error('verifier exited before readiness: '+errors);
  await delay(25);
 }
 assert.ok(stage,'verifier reached the explicit runner substitute');
 const exit=once(child,'exit');child.kill('SIGKILL');const [code,signal]=await exit;
 assert.equal(code,null);assert.equal(signal,'SIGKILL');
 const store=new SQLiteStore(database);
 try{
  const before=await store.transact(s=>structuredClone(s));
  assert.equal(before.workspaceRegistry.length,1);assert.equal(before.workspaceRegistry[0].status,'active');
  assert.equal(before.verifierEvidence?.length??0,0);assert.equal(before.tasks[0].state,'review');
  assert.deepEqual(await reconcileWorkspaces({store,allowedRoots:[root],clock:()=>now+1}),[]);
  assert.ok((await lstat(stage)).isDirectory());
  const expired=lease.reviewExpiresAt+1;
  const reaped=await reconcileWorkspaces({store,allowedRoots:[root],clock:()=>expired});
  assert.equal(reaped.length,1);assert.equal(reaped[0].status,'cleaned');
  await assert.rejects(lstat(stage),{code:'ENOENT'});
  let calls=0;
  await assert.rejects(createRepositoryArtifactVerifier({clock:()=>expired,runnerFactory:()=>{calls++;return fixedRunner();}})({...args,store}),/stale workspace lease/);
  assert.equal(calls,0);
  assert.equal(await store.transact(s=>s.verifierEvidence?.length??0),0);
  const next=await store.transact(s=>reserveReview(s,'dev','replacement-F',expired,60000,args.spec.id,3));
  assert.ok(next);assert.notEqual(next.reviewToken,lease.reviewToken);
  const verdict=await createRepositoryArtifactVerifier({clock:()=>expired,runnerFactory:fixedRunner})({...args,store,owner:'replacement-F',leaseToken:next.reviewToken});
  assert.equal(verdict.passed,true);
  const final=await store.transact(s=>structuredClone(s));
  assert.equal(final.tasks[0].artifact,JSON.stringify(args.artifact));
  assert.equal(final.verifierEvidence.length,1);
  assert.equal(final.verifierEvidence[0].evidenceSha256,hash(verdict.evidence));
  assert.ok(final.workspaceRegistry.every(r=>r.status==='cleaned'));
  for(const log of JSON.parse(verdict.evidence).logs)assert.equal(hash(await readFile(log.ref)),log.sha256);
 }finally{store.close();}
}));
