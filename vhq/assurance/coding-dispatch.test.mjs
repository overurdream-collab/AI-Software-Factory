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
 return {context,state,imageDigest};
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
 const r=await createCodingDispatch({repositoryPath:path,imageDigest})();
 assert.equal(r.reason,'wrong-repository');
});
test('clean bounded result includes no patch or remote delivery claim',()=>{
 const valid=evidence();
 assert.deepEqual(validateCodingEvidence(valid),{taskId,candidateTree:'a'.repeat(40),
  artifactSha256:valid.context.artifactSha256,testsPassed:7,model:'qwen2.5-coder:7b',runtime:'docker',published:false});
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
