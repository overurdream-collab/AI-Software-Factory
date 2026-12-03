import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CODING_PILOT_REVISION as revision,createCodingDispatch,validateCodingEvidence} from './coding-dispatch.mjs';

const sha = input => createHash('sha256').update(input).digest('hex');
const repo = 'overurdream-collab/AI-Software-Factory';
const taskId = 'app-live-' + revision.slice(0,12);
const source = 'fixtures/app-pilot/server.mjs';
const attemptId = 'attempt-local-fixture';
const imageDigest = 'sha256:'+'d'.repeat(64);
function evidence(){
 const artifact={version:2,kind:'repository-patch',repository:repo,taskId,baseCommit:revision,
  candidateTree:'a'.repeat(40),patch:'synthetic bounded patch',changedPaths:[source],attemptId};
 artifact.patchSha256=sha(artifact.patch);
 const artifactSha256=sha(JSON.stringify(artifact));
 const context={sourceRevision:revision,baseBranch:'dot/app-factory-pilot',imageDigest,model:'qwen2.5-coder:7b',
  providerObservation:{modelDigest:'dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364'},
  spec:{id:taskId,repository:repo,baseCommit:revision,testPlanId:'task-app-v1',allowedPaths:[source]},
  artifact,artifactSha256,acceptedAt:'2026-12-03T12:00:00Z'};
 const assertion={kind:'acceptance',passed:true,repository:repo,verifierId:'app-independent-F',runtime:'docker',
  imageDigest,baseCommit:revision,taskId,attemptId,candidateTree:artifact.candidateTree,
  patchSha256:artifact.patchSha256,tests:{total:7,passed:7,failed:0,skipped:0,todo:0}};
 const state={tasks:[{id:taskId,attemptId,state:'accepted'}],attempts:[{taskId,attemptId,phase:'review',
  owner:'app-independent-F',state:'passed',artifactSha256,evidence:JSON.stringify(assertion)}]};
 return {context,state,imageDigest,revision,baseBranch:'dot/app-factory-pilot'};
}
test('no explicit local pins cannot execute', async ()=>{
 const r=await createCodingDispatch()();
 assert.equal(r.status,'blocked');assert.equal(r.reason,'setup-required');
});
test('unapproved origin is blocked before Docker or an inference request', async t=>{
 const path=await mkdtemp(join(tmpdir(),'vhq-code-test-'));
 t.after(()=>rm(path,{recursive:true,force:true}));
 execFileSync('git',['init','-q'],{cwd:path});
 execFileSync('git',['config','remote.origin.url','https://example.invalid/unapproved.git'],{cwd:path});
 const r=await createCodingDispatch({repositoryPath:path,imageDigest,sourceRevision:revision,baseBranch:'coord/test',evidenceRoot:join(path,'evidence')})();
 assert.equal(r.reason,'wrong-repository');
});
test('clean bounded result includes no patch or remote delivery claim',()=>{
 const valid=evidence();
 assert.deepEqual(validateCodingEvidence(valid),{taskId,candidateTree:'a'.repeat(40),
  artifactSha256:valid.context.artifactSha256,patchSha256:valid.context.artifact.patchSha256,testsPassed:7,model:'qwen2.5-coder:7b',runtime:'docker',published:false});
});
test('different commit, altered patch, substituted verifier, or missing attestation are blocked',()=>{
 const mutations=[
  x=>x.context.sourceRevision='f'.repeat(40),
  x=>x.context.artifact.patch+='t',
  x=>x.state.attempts[0].owner='builder',
  x=>x.state.attempts=[],
  x=>x.state.attempts={},
  x=>x.state.tasks=[null],
  x=>x.context.providerObservation.modelDigest='b'.repeat(64),
  x=>x.state.tasks[0].state='queued',
  x=>{const a=x.state.attempts[0];a.evidence=JSON.stringify({...JSON.parse(a.evidence),tests:{total:7,passed:6,failed:0,skipped:1,todo:0}});},
  x=>x.state.attempts[0].evidence='garbage',
 ];
 for(const mutate of mutations){const x=evidence();mutate(x);assert.equal(validateCodingEvidence(x),null);}
});

test('pinned source can be materialized when reachable only from a remote-tracking ref',async t=>{
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util'),
 {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const exec=promisify(execFile),root=await mkdtemp(join(tmpdir(),'pinned-worker-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const local=join(root,'local'),checkout=join(root,'checkout');await mkdir(local);
 const git=async(cwd,args,timeout=10000)=>{try{const r=await exec('git',args,{cwd,timeout});return {code:0,output:r.stdout};}catch(e){return {code:e.code,output:e.stdout};}};
 const must=async(...args)=>{const r=await git(local,args);assert.equal(r.code,0,args.join(' '));return r.output.trim();};
 await must('init','-q','-b','original');await must('config','user.name','Fixtures');await must('config','user.email','fixtures@example.invalid');
 await writeFile(join(local,'src.txt'),'approved\n');await must('add','src.txt');await must('commit','-qm','approved fixture');
 const pin=await must('rev-parse','HEAD');await must('update-ref','refs/remotes/origin/approved',pin);
 await must('switch','--orphan','operator');await must('rm','-rf','--ignore-unmatch','.');
 await must('commit','--allow-empty','-qm','unrelated operator checkout');await must('branch','-D','original');
 const {materializeLocalRevision}=await import('./coding-dispatch.mjs');
 await materializeLocalRevision({git,root,local,checkout,revision:pin});
 assert.equal((await git(checkout,['show','HEAD:src.txt'])).output,'approved\n');
});

test('current source and task intent are bound together; historical success cannot attest a new request',()=>{
 const x=evidence(),current='c'.repeat(40),digest='d'.repeat(64);
 const nextId='app-live-'+current.slice(0,12)+'-'+digest.slice(0,16);
 x.revision=current;x.baseBranch='coord/unified';x.intentDigest=digest;
 x.context.sourceRevision=current;x.context.baseBranch=x.baseBranch;x.context.intentDigest=digest;
 x.context.spec.id=nextId;x.context.spec.baseCommit=current;
 x.context.artifact.taskId=nextId;x.context.artifact.baseCommit=current;
 const artifactSha256=sha(JSON.stringify(x.context.artifact));x.context.artifactSha256=artifactSha256;
 x.state.tasks[0].id=nextId;x.state.attempts[0].taskId=nextId;x.state.attempts[0].artifactSha256=artifactSha256;
 const a=JSON.parse(x.state.attempts[0].evidence);a.taskId=nextId;a.baseCommit=current;x.state.attempts[0].evidence=JSON.stringify(a);
 assert.equal(validateCodingEvidence(x).taskId,nextId);
 assert.equal(validateCodingEvidence({...x,intentDigest:'e'.repeat(64)}),null);
 assert.equal(validateCodingEvidence({...x,revision}),null);
});
