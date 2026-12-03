import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {runSecurityAgent} from './security-agent.mjs';

async function fixture(t,files){
 const repositoryPath=await mkdtemp(join(tmpdir(),'vhq-security-'));
 t.after(()=>rm(repositoryPath,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:repositoryPath,encoding:'utf8'}).trim();
 git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
 for(const [name,data] of Object.entries(files)){
  await mkdir(dirname(join(repositoryPath,name)),{recursive:true});
  await writeFile(join(repositoryPath,name),data);
 }
 git('add','.');git('commit','-qm','fixture');
 return {repositoryPath,revision:git('rev-parse','HEAD')};
}
const pilot={profile:'pilot',scopePaths:['fixtures/app-pilot']};
const app='fixtures/app-pilot/server.mjs';
const check=(result,id)=>result.checks.find(x=>x.id===id);

test('dependency-free approved pilot scope scans exact commit only without candidate execution',async t=>{
 const candidate="import {writeFileSync} from 'node:fs'; writeFileSync('candidate-ran','forbidden');\n";
 const x=await fixture(t,{[app]:candidate,'outside.txt':'AKIA'+'A'.repeat(16)});
 await writeFile(join(x.repositoryPath,app),'ghp_'+'A'.repeat(36));
 const r=await runSecurityAgent({...x,...pilot});
 assert.equal(r.status,'pass');
 assert.equal(r.revision,x.revision);
 assert.equal(r.coverage.candidateCodeExecuted,false);
 assert.equal(r.coverage.filesScanned,1);
 assert.equal(check(r,'dependency-advisories').applicability,'not-applicable-in-pilot');
 await assert.rejects(access(join(x.repositoryPath,'candidate-ran')),{code:'ENOENT'});
});
test('flags supported secrets and potential risky source without echoing matched content',async t=>{
 const marker='ghp_'+'B'.repeat(36);
 const x=await fixture(t,{[app]:'const KEY = "'+marker+'";\nconst lookup = (input) => eval(input);\n'});
 const r=await runSecurityAgent({...x,...pilot});
 assert.equal(r.status,'fail');
 assert.equal(check(r,'committed-secrets').findings[0].path,app);
 assert.equal(check(r,'committed-secrets').findings[0].line,1);
 assert.equal(check(r,'static-risk-patterns').findings[0].rule,'dynamic-eval');
 assert.ok(!JSON.stringify(r).includes(marker));
 assert.ok(!JSON.stringify(r).includes('eval(input)'));
});
test('normal release and manifest-bearing pilots are blocked without advisory evidence',async t=>{
 const x=await fixture(t,{[app]:'export const clean = true;\n','fixtures/app-pilot/package.json':'{"name":"fixture"}\n'});
 for(const r of [await runSecurityAgent(x),await runSecurityAgent({...x,...pilot})]){
  assert.equal(r.status,'blocked');
  assert.equal(check(r,'dependency-advisories').status,'blocked');
 }
 assert.equal((await runSecurityAgent({...x,scopePaths:[app]})).status,'blocked');
});
test('unresolved revision, branch alias, empty scope and incomplete tree are blocked',async t=>{
 const x=await fixture(t,{[app]:Buffer.from([0,1])});
 for(const r of [await runSecurityAgent({...x,...pilot,revision:'HEAD'}),await runSecurityAgent({...x,...pilot,revision:'0'.repeat(40)}),await runSecurityAgent({...x,profile:'pilot',scopePaths:['empty/target']}),await runSecurityAgent({...x,...pilot})]){
  assert.equal(r.status,'blocked');
 }
});
