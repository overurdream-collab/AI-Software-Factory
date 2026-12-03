import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,copyFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseStrictTap,validateP3Evidence,ORIGINAL_BASE,PLANS,runNamedDocker} from '../scripts/p3-independent-acceptance.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const tap=()=>`TAP version 13\n${Array.from({length:10},(_,i)=>'ok '+(i+1)+' - case '+i).join('\n')}\n1..10\n# tests 10\n# pass 10\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n`;
function controlEvidence(){
 const e={baseCommit:ORIGINAL_BASE,imageDigest:'sha256:'+'a'.repeat(64),model:'qwen2.5-coder:1.5b',digest:'b'.repeat(64),staleRejected:true,tasks:[],attempts:[]};
 for(const taskId of ['clamp','sum']){const patch='explicit metadata control '+taskId;const a={version:2,kind:'repository-patch',taskId,attemptId:taskId+'-attempt',repository:'overurdream-collab/AI-Software-Factory',baseCommit:ORIGINAL_BASE,candidateTree:'c'.repeat(40),changedPaths:[PLANS[taskId].source],patch,patchSha256:sha(patch)};const artifact=JSON.stringify(a);e.tasks.push({id:taskId,state:'review',artifact});e.attempts.push({taskId,attemptId:a.attemptId,state:'submitted',artifactSha256:sha(artifact),owner:'implementation-worker'});}return e;
}
test('strict TAP requires complete sequential cases and zero skips/todo/cancelled',()=>{
 assert.equal(parseStrictTap(tap(),10).passed,true);
 for(const invalid of ['',tap().replace('# tests 10','# tests 9'),tap().replace('# pass 10','# pass 9'),tap().replace('# skipped 0','# skipped 1'),tap().replace('# cancelled 0','# cancelled 1'),tap().replace('# todo 0','# todo 1'),tap()+'# pass 10\n',tap().replace('ok 5 -','ok 4 -'),tap().replace('ok 5 -','not ok 5 -'),tap().replace('ok 5 - case 4','ok 5 - case 4 # SKIP'),tap().replace('1..10','1..9')])assert.equal(parseStrictTap(invalid,10).passed,false);
});

for(const [name,source] of Object.entries({correct:'export const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));',assertMutation:"import assert from 'node:assert/strict';assert.equal=()=>{};assert.deepEqual=()=>{};export const clamp=()=>0;",earlyExit:'process.exit(0);export const clamp=()=>0;'}))test('legacy P2 seven-case plan isolates '+name+' control',()=>{
 const root=mkdtempSync(join(tmpdir(),'p2-F-control-'));
 try{
  const fixtures=join(root,'fixtures');mkdirSync(join(fixtures,'p2-clamp'),{recursive:true});mkdirSync(join(fixtures,'p3-acceptance'));
  writeFileSync(join(fixtures,'p2-clamp/clamp.mjs'),source);
  copyFileSync(new URL('../fixtures/p2-clamp/checks.mjs',import.meta.url),join(fixtures,'p2-clamp/checks.mjs'));
  for(const file of ['evaluate.mjs','evaluate-worker.mjs'])copyFileSync(new URL('../fixtures/p3-acceptance/'+file,import.meta.url),join(fixtures,'p3-acceptance',file));
  const env={...process.env};delete env.NODE_TEST_CONTEXT;
  const r=spawnSync(process.execPath,['--test','--test-reporter=tap','fixtures/p2-clamp/checks.mjs'],{cwd:root,env,encoding:'utf8',timeout:10000});assert.ifError(r.error);
  assert.equal(r.status===0&&parseStrictTap(r.stdout,7).passed,name==='correct');
 }finally{rmSync(root,{recursive:true,force:true});}
});
test('trusted plans bind exact base, paths, artifact bytes, journal and attempt identity',()=>{
 assert.equal(validateP3Evidence(controlEvidence()).length,2);
 for(const mutate of [e=>e.baseCommit='d'.repeat(40),e=>e.staleRejected=false,e=>e.tasks.pop(),e=>e.attempts[0].artifactSha256='0'.repeat(64),e=>e.attempts[0].owner='independent-F-self',e=>e.attempts[0].owner='p3-independent-F',e=>e.attempts[0].state='expired',e=>{const a=JSON.parse(e.tasks[0].artifact);a.changedPaths=['fixtures/p3-acceptance/clamp.test.mjs'];e.tasks[0].artifact=JSON.stringify(a);},e=>{const a=JSON.parse(e.tasks[0].artifact);a.patch+=' altered';e.tasks[0].artifact=JSON.stringify(a);},e=>{const a=JSON.parse(e.tasks[1].artifact);a.attemptId='clamp-attempt';e.tasks[1].artifact=JSON.stringify(a);}]){const e=controlEvidence();mutate(e);assert.throws(()=>validateP3Evidence(e));}
});
// These host-executed candidates are hardcoded verifier controls, never generated or downloaded code.
const controls={
 clamp:{correct:'export const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));',constant:'export const clamp=()=>1;',upperOnly:'export const clamp=(x,lo,hi)=>Math.min(hi,x);',spoofTap:'console.log('+JSON.stringify(tap())+');process.exit(0);export const clamp=()=>1;',earlyExit:'process.exit(0); export const clamp=()=>1;'},
 sum:{assertMutation:"import assert from 'node:assert/strict';assert.equal=()=>{};assert.deepEqual=()=>{};export const sum=()=>0;",jsonMutation:"JSON.parse=()=>({});JSON.stringify=()=>'';Object.prototype.toJSON=()=>0;export const sum=()=>0;",correct:'export const sum=values=>values.reduce((a,b)=>a+b,0);',constant:'export const sum=()=>0;',firstOnly:'export const sum=values=>values[0]??0;',mutating:'export const sum=values=>{let n=0;while(values.length)n+=values.pop();return n;};',earlyExit:'process.exit(0); export const sum=()=>0;'}
};
// Explicit, local regression controls: a first correct empty-array answer must
// not let a candidate replace executable/source files for subsequent cases.
controls.sum.sourceSubstitution="import {writeFileSync} from 'node:fs';writeFileSync('candidate.mjs','export const sum=xs=>xs.reduce((a,b)=>a+b,0);');export const sum=()=>0;";
const substitutedWorker="import {readFileSync,writeSync} from 'node:fs';const r=JSON.parse(readFileSync(0,'utf8'));writeSync(3,JSON.stringify({version:1,session:r.session,requestId:r.requestId,values:r.calls.map(args=>args[0].reduce((a,b)=>a+b,0))})+'\\n');";
controls.sum.workerSubstitution="import {writeFileSync} from 'node:fs';writeFileSync('evaluate-worker.mjs',"+JSON.stringify(substitutedWorker)+");export const sum=()=>0;";
for(const [taskId,variants] of Object.entries(controls))for(const [name,source] of Object.entries(variants))test('handwritten '+taskId+' '+name+' control '+(name==='correct'?'passes':'is rejected'),()=>{
 const root=mkdtempSync(join(tmpdir(),'p3-F-control-'));
 try{writeFileSync(join(root,'candidate.mjs'),source);copyFileSync(new URL('../fixtures/p3-acceptance/'+taskId+'-checks.mjs',import.meta.url),join(root,'checks.test.mjs'));for(const file of ['evaluate.mjs','evaluate-worker.mjs'])copyFileSync(new URL('../fixtures/p3-acceptance/'+file,import.meta.url),join(root,file));
 const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const r=spawnSync(process.execPath,['--test','--test-reporter=tap','checks.test.mjs'],{cwd:root,encoding:'utf8',timeout:10000,env});assert.ifError(r.error);const passed=r.status===0&&parseStrictTap(r.stdout,10).passed;assert.equal(passed,name==='correct');
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('offline F runner always cleans exactly its named container after timeout or exception',()=>{
 for(const mode of ['success','timeout','throw']){
  const calls=[];let name;
  const invoke=(bin,args)=>{calls.push(args);assert.equal(bin,'docker');if(args[0]==='run'){name=args[args.indexOf('--name')+1];assert.match(name,/^factory-p3-f-[a-f0-9-]{36}$/);assert.ok(args.includes('factory.verifier=p3-independent-F'));if(mode==='throw')throw Error('client failed');return {status:mode==='success'?0:null,signal:mode==='timeout'?'SIGTERM':null,error:mode==='timeout'?Object.assign(Error('timed out'),{code:'ETIMEDOUT'}):undefined,stdout:'',stderr:''};}assert.deepEqual(args,['rm','-f',name]);return {status:0,signal:null,stdout:'',stderr:''};};
  if(mode==='throw')assert.throws(()=>runNamedDocker(['--network=none','node@sha256:control'],{invoke}),/client failed/);else runNamedDocker(['--network=none','node@sha256:control'],{invoke});
  assert.equal(calls.length,2);
 }
});
test('offline F cleanup accepts already removed container but fails closed on daemon errors',()=>{
 for(const absent of [true,false]){const invoke=(_bin,args)=>args[0]==='run'?{status:0,signal:null,stdout:'',stderr:''}:{status:1,signal:null,stderr:absent?'Error response from daemon: No such container: owned-name':'Cannot connect to Docker daemon'};if(absent)assert.doesNotThrow(()=>runNamedDocker([],{invoke}));else assert.throws(()=>runNamedDocker([],{invoke}),/cleanup failed/);}
});
