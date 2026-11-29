import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const id='worker-pilot-02864fcb-bf71-429b-8a67-75e37d640a2d';
const attempt='bc0c3e51-5ce3-47a8-a18a-0d5a55d0d9f2';
const sha=s=>createHash('sha256').update(s).digest('hex');
const source='export function add(a,b) { return a-b; }\n';
const originalTest="import assert from 'node:assert/strict'; import {add} from './add.mjs'; for(const [a,b] of [[2,3],[-4,7],[0,0],[9,-2],[1.5,2.25]]) assert.equal(add(a,b),a+b); console.log('trusted fixture assertions passed');\n";
async function main(){
 const e=process.env;
 assert.equal(e.PGHOST,'127.0.0.1');assert.equal(e.PGPORT,'55432');assert.equal(e.PGUSER,'factory_app');assert.equal(e.PGDATABASE,'factory_test_db');assert.ok(e.PGPASSWORD);
 const {Client}=await import('pg');
 const c=new Client({host:'127.0.0.1',port:55432,user:'factory_app',password:e.PGPASSWORD,database:'factory_test_db',options:'-c default_transaction_read_only=on',connectionTimeoutMillis:3000,statement_timeout:5000});
 let row;
 try{await c.connect();const q=await c.query("SELECT current_database() AS db, CASE WHEN octet_length(payload::text)<=8388608 THEN payload ELSE NULL END AS payload FROM factory.factory_state WHERE id=1");row=q.rows[0];assert.equal(row.db,'factory_test_db');}finally{await c.end();}
 const s=row.payload,t=s.tasks.find(t=>t.id===id),spec=s.specs[id];
 assert.equal(t.state,'review');assert.equal(t.attemptId,attempt);
 const a=JSON.parse(t.artifact);assert.equal(a.taskId,id);assert.equal(a.attemptId,attempt);assert.equal(a.baseCommit,spec.baseCommit);assert.equal(a.repository,'fixture/local');assert.equal(a.version,2);assert.equal(a.kind,'repository-patch');assert.equal(sha(a.patch),a.patchSha256);assert.ok(Buffer.byteLength(a.patch)<=4096);assert.deepEqual(a.changedPaths,['add.mjs']);assert.deepEqual(spec.allowedPaths,['add.mjs']);
 const events=s.repositoryEvidence.filter(x=>x.taskId===id&&x.attemptId===attempt);
 const base=events.find(x=>x.phase==='baseline'),green=events.find(x=>x.phase==='candidate-1'),ready=events.find(x=>x.phase==='candidate-ready');
 assert.equal(base.runtime,'docker');assert.equal(green.runtime,'docker');assert.equal(base.commands[0].exitCode,1);assert.equal(green.commands[0].exitCode,0);assert.equal(base.imageDigest,green.imageDigest);assert.match(base.imageDigest,/^sha256:[a-f0-9]{64}$/);assert.equal(ready.generation.cost,0);assert.match(ready.generation.model,/:free$/);assert.equal(ready.patchSha256,a.patchSha256);assert.equal(ready.candidateTree,a.candidateTree);
 const journal=s.attempts.find(x=>x.taskId===id&&x.attemptId===attempt&&x.phase==='execution');assert.equal(journal.state,'submitted');assert.equal(journal.artifactSha256,sha(t.artifact));
 // Reconstruct known fixture files, not the deleted original commit. Compare exact candidate tree.
 const dir=mkdtempSync(join(tmpdir(),'vhq-review-'));
 try{
 const git=(...args)=>execFileSync('git',['-c','core.autocrlf=false','-c','core.hooksPath=/dev/null',...args],{cwd:dir,encoding:'utf8',timeout:20000}).trim();
 git('init','-q');writeFileSync(join(dir,'add.mjs'),source);writeFileSync(join(dir,'test.mjs'),originalTest);git('add','--','add.mjs','test.mjs');
 const baseTree=git('write-tree');
 // Validate the patch before applying it; only a tracked public source file is permitted.
 const patchPath=join(dir,'.git','review.patch');writeFileSync(patchPath,a.patch);
 assert.equal(git('apply','--numstat',patchPath).split('\t').at(-1),'add.mjs');
 git('apply','--check','--index',patchPath);git('apply','--index',patchPath);
 assert.equal(git('diff','--cached','--name-only',baseTree),'add.mjs');
 assert.equal(git('write-tree'),a.candidateTree);
 const candidate=execFileSync('git',['show',':add.mjs'],{cwd:dir,encoding:'utf8'});
 assert.match(candidate,/^\s*export\s+function\s+add\s*\(\s*a\s*,\s*b\s*\)\s*\{\s*return\s+a\s*\+\s*b\s*;?\s*\}\s*$/);
 // Independent trusted tests, no host execution of candidate. No mounts or network.
 const test="\nimport assert from 'node:assert/strict';\nfor(const [a,b] of [[3,8],[-9,-4],[100,-99],[0,7],[0.25,0.5],[1234,5678]]) assert.equal(add(a,b),a+b);\nconsole.log('6 independent assertions passed');\n";
 const run=code=>{const name='vhq-f-check-'+crypto.randomUUID();try{return execFileSync('docker',['run','--rm','--name',name,'-i','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=65534:65534','--memory=128m','--cpus=0.5','--pids-limit=32','node@'+base.imageDigest,'node','--input-type=module','-'],{input:code+test,encoding:'utf8',timeout:25000,maxBuffer:65536});}finally{try{execFileSync('docker',['rm','-f',name],{stdio:'ignore',timeout:10000});}catch{}}};
 let red=false;try{run(source);}catch(err){if(err.status===1&&String(err.stderr).includes('AssertionError'))red=true;else throw Error('baseline infrastructure failure');}assert.ok(red,'baseline must fail');
 const out=run(candidate);assert.equal(out.trim(),'6 independent assertions passed');
 console.log(JSON.stringify({taskId:id,attemptId:attempt,model:ready.generation.model,generationId:ready.generation.id,cost:0,imageDigest:base.imageDigest,originalBaseCommit:a.baseCommit,reconstructedBaseTree:baseTree,candidateTree:a.candidateTree,patchSha256:a.patchSha256,artifactSha256:journal.artifactSha256,independentAssertions:6,baseline:'red',candidate:'green',verdict:'partial-evidence-only',blocker:'original base commit not retained; F exact-base acceptance and C delivery not authorized'},null,2));
 }finally{rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error('Review stopped:',e.code||e.name);process.exitCode=1;});
