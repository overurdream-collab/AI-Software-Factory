import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,mkdirSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
export const ORIGINAL_BASE='353291288c07e937d41a67f2ea43bfd26c7697f2';
export const PLANS=Object.freeze({clamp:Object.freeze({source:'fixtures/p2-clamp/clamp.mjs',tests:10}),sum:Object.freeze({source:'fixtures/p3-sum/sum.mjs',tests:10})});
const sha=x=>createHash('sha256').update(x).digest('hex');
const oid=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const git=(cwd,args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','core.autocrlf=false',...args],{cwd,encoding:'utf8',timeout:30000,maxBuffer:1048576,env:{PATH:process.env.PATH,HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',LC_ALL:'C'}});
// Offline F audit owns only this random container name; it does not reconcile worker resources.
export function runNamedDocker(args,{invoke=spawnSync}={}){
 const name='factory-p3-f-'+randomUUID();
 try{return invoke('docker',['run','--name',name,'--label','factory.verifier=p3-independent-F','--label','factory.audit=true',...args],{encoding:'utf8',timeout:60000,maxBuffer:262144});}
 finally{
  const cleanup=invoke('docker',['rm','-f',name],{encoding:'utf8',timeout:15000,maxBuffer:65536});
  if(cleanup.error||cleanup.signal||cleanup.status!==0&&!/No such (?:container|object)/i.test(cleanup.stderr??''))throw Error('independent F container cleanup failed for '+name,{cause:cleanup.error});
 }
}
export function parseStrictTap(stdout,count){
 const read=name=>{const rows=[...stdout.matchAll(new RegExp('^# '+name+' ([0-9]+)\\r?$','gm'))];return rows.length===1?Number(rows[0][1]):null;};
 const counts=Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(k=>[k,read(k)]));
 const plan=[...stdout.matchAll(/^1\.\.([0-9]+)\r?$/gm)];
 const cases=[...stdout.matchAll(/^ok ([0-9]+) - .+$/gm)].map(x=>Number(x[1]));
 const passed=counts.tests===count&&counts.pass===count&&counts.fail===0&&counts.cancelled===0&&counts.skipped===0&&counts.todo===0&&plan.length===1&&Number(plan[0][1])===count&&cases.length===count&&cases.every((n,i)=>n===i+1)&&!/^not ok /m.test(stdout)&&!/^(?:not )?ok .+ # (?:SKIP|TODO)\b/im.test(stdout);
 return {...counts,passed};
}
export function validateP3Evidence(e,expectedBase=ORIGINAL_BASE){
 assert.ok(oid(expectedBase),'trusted base required');assert.equal(e.baseCommit,expectedBase,'base mismatch');
 assert.match(e.imageDigest,/^sha256:[a-f0-9]{64}$/);assert.equal(e.model,'qwen2.5-coder:1.5b');assert.match(e.digest,/^[a-f0-9]{64}$/);
 assert.equal(e.staleRejected,true);assert.equal(e.tasks?.length,2);assert.deepEqual(e.tasks.map(t=>t.id).sort(),['clamp','sum']);
 const ids=new Set();
 return e.tasks.map(t=>{
  assert.equal(t.state,'review');const a=JSON.parse(t.artifact),p=PLANS[t.id];
  assert.equal(a.version,2);assert.equal(a.kind,'repository-patch');assert.equal(a.taskId,t.id);
  assert.equal(a.repository,'overurdream-collab/AI-Software-Factory');assert.equal(a.baseCommit,expectedBase);
  assert.ok(typeof a.attemptId==='string'&&a.attemptId&&!ids.has(a.attemptId),'distinct attempt identity required');ids.add(a.attemptId);
  assert.ok(oid(a.candidateTree));assert.deepEqual(a.changedPaths,[p.source]);
  assert.ok(typeof a.patch==='string'&&a.patch.length&&Buffer.byteLength(a.patch)<=16384);assert.equal(sha(a.patch),a.patchSha256);
  const attempts=e.attempts?.filter(x=>x.taskId===t.id&&x.attemptId===a.attemptId&&x.state==='submitted');assert.equal(attempts?.length,1);
  assert.equal(attempts[0].artifactSha256,sha(t.artifact),'attempt journal must bind exact serialized artifact');
  assert.ok(attempts[0].owner&&attempts[0].owner!=='p3-independent-F'&&!/^independent-F/.test(attempts[0].owner),'verifier cannot implement its candidate');
  return a;
 });
}
export function verifyP3Evidence({evidenceFile,repositoryPath=resolve('.'),outputRoot,expectedBase=ORIGINAL_BASE,testedCommits={}}){
 const raw=readFileSync(evidenceFile),e=JSON.parse(raw),artifacts=validateP3Evidence(e,expectedBase);
 const repo=resolve(repositoryPath),output=resolve(outputRoot);
 assert.ok(output!==repo&&!output.startsWith(repo+sep),'evidence must be outside repository');mkdirSync(output,{recursive:true,mode:0o700});
 const results=[];
 for(const a of artifacts){
  const startedAt=Date.now();
  const plan=PLANS[a.taskId],root=mkdtempSync(join(tmpdir(),'p3-F-')),checkout=join(root,'checkout'),stage=join(root,'stage');
  chmodSync(root,0o755);mkdirSync(stage,{mode:0o755});
  const checks=readFileSync(new URL('../fixtures/p3-acceptance/'+a.taskId+'-checks.mjs',import.meta.url));
  try{
   git(root,['clone','--no-local','--no-checkout','--',repo,checkout]);git(checkout,['checkout','--detach',expectedBase]);
   assert.equal(git(checkout,['status','--porcelain']),'');
   const before=git(checkout,['ls-tree',expectedBase,'--',plan.source]).trim();assert.match(before,/^100644 blob [a-f0-9]{40}\t/);
   const run=phase=>{
    const source=git(checkout,['show',':'+plan.source]);assert.ok(Buffer.byteLength(source)<=16384);
    writeFileSync(join(stage,'candidate.mjs'),source,{mode:0o644});writeFileSync(join(stage,'checks.test.mjs'),checks,{mode:0o644});
    const argv=['--rm','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--memory=256m','--cpus=1','--pids-limit=64','--user=65534:65534','--mount','type=bind,src='+stage+',dst=/project,readonly','-w','/project','node@'+e.imageDigest,'node','--test','--test-reporter=tap','checks.test.mjs'];
    const r=runNamedDocker(argv);
    const logs={};for(const channel of ['stdout','stderr']){const value=r[channel]??'',name=a.taskId+'-'+phase+'.'+channel+'.log';writeFileSync(join(output,name),value,{mode:0o600});logs[channel]={file:name,sha256:sha(value)};}
    assert.ifError(r.error);assert.equal(r.signal,null,'sandbox must finish without signal');
    return {exitCode:r.status,tests:parseStrictTap(r.stdout,plan.tests),logs};
   };
   const baseline=run('baseline');assert.equal(baseline.exitCode,1,'baseline must fail');assert.ok(!baseline.tests.passed);assert.equal(baseline.tests.tests,plan.tests,'baseline must run the full trusted suite');assert.ok(baseline.tests.fail>0);assert.equal(baseline.tests.pass+baseline.tests.fail,plan.tests);for(const k of ['cancelled','skipped','todo'])assert.equal(baseline.tests[k],0);
   if(testedCommits[a.taskId]){
    const head=testedCommits[a.taskId];assert.ok(oid(head));git(checkout,['checkout','--detach',head]);
    assert.deepEqual(git(checkout,['rev-list','--parents','-n','1',head]).trim().split(' '),[head,expectedBase],'tested head must have exact base parent');
   }else{const patch=join(root,'candidate.diff');writeFileSync(patch,a.patch);git(checkout,['apply','--index','--binary','--',patch]);}
   assert.equal(git(checkout,['write-tree']).trim(),a.candidateTree,'candidate tree mismatch');
   assert.deepEqual(git(checkout,['diff','--name-only','-z',expectedBase,'--']).split('\0').filter(Boolean),[plan.source]);
   assert.equal(sha(git(checkout,['diff','--binary','--no-ext-diff','--no-textconv',expectedBase,'--'])),a.patchSha256);
   assert.match(git(checkout,['ls-files','--stage','--',plan.source]),/^100644 /,'candidate must remain regular source');
   const candidate=run('candidate'),passed=candidate.exitCode===0&&candidate.tests.passed;
   const evidence={version:1,kind:'acceptance',verifierId:'p3-independent-F',startedAt,finishedAt:Math.max(startedAt,Date.now()),taskId:a.taskId,attemptId:a.attemptId,baseCommit:expectedBase,repository:a.repository,patchSha256:a.patchSha256,candidateTree:a.candidateTree,model:e.model,modelDigest:e.digest,imageDigest:e.imageDigest,planSha256:sha(checks),...(testedCommits[a.taskId]?{testedCommit:testedCommits[a.taskId]}:{}),commands:[{argv:['node','--test','--test-reporter=tap','checks.test.mjs'],cwd:'.',exitCode:candidate.exitCode,status:passed?'passed':'failed'}],tests:{total:candidate.tests.tests,passed:candidate.tests.pass,failed:candidate.tests.fail,skipped:candidate.tests.skipped,todo:candidate.tests.todo},logs:Object.values(candidate.logs).map(x=>({ref:join(output,x.file),sha256:x.sha256})),runtime:'docker',baseline,candidate,passed};
   writeFileSync(join(output,a.taskId+'-acceptance.json'),JSON.stringify(evidence,null,2)+'\n',{mode:0o600});results.push(evidence);
   assert.equal(passed,true,'independent acceptance rejected '+a.taskId);
  }finally{rmSync(root,{recursive:true,force:true});}
 }
 const report={version:1,kind:'independent-p3-artifact-acceptance',sourceEvidenceSha256:sha(raw),expectedBase,passed:results.length===2&&results.every(x=>x.passed),results,scope:'Exact retained artifacts only; does not certify simultaneous inference, generation-phase crash, delivery-phase recovery or 24-hour service.'};
 writeFileSync(join(output,'acceptance.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});return report;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){assert.ok(process.argv[2]&&process.argv[3],'usage: node scripts/p3-independent-acceptance.mjs evidence.json OUTPUT_DIR [TRUSTED_BASE]');console.log(JSON.stringify(verifyP3Evidence({evidenceFile:process.argv[2],outputRoot:process.argv[3],expectedBase:process.argv[4]??ORIGINAL_BASE,testedCommits:process.env.P3_TESTED_COMMITS_FILE?JSON.parse(readFileSync(process.env.P3_TESTED_COMMITS_FILE,'utf8')):{}}),null,2));}
