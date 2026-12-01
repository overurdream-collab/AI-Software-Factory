import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {basename,dirname} from 'node:path';
// F's process owns assertions and TAP. It never imports the candidate module.
// Capture trusted executable bytes before any untrusted child runs. /work is
// writable inside E, so later cases must never reload a mutable helper file.
const workerSource=readFileSync(new URL('./evaluate-worker.mjs',import.meta.url),'utf8');
const candidateSources=new Map();
export function evaluate(fn,calls,candidateFile=new URL('./candidate.mjs',import.meta.url)){
 assert.ok(['clamp','sum'].includes(fn));assert.ok(Array.isArray(calls)&&calls.length>0&&calls.length<=128);
 assert.ok(candidateFile instanceof URL&&candidateFile.protocol==='file:','trusted candidate file URL required');
 const candidatePath=fileURLToPath(candidateFile);
 assert.ok(['candidate.mjs','clamp.mjs'].includes(basename(candidatePath)),'unsupported candidate module');
 if(!candidateSources.has(candidateFile.href)){
  const source=readFileSync(candidateFile,'utf8');assert.ok(Buffer.byteLength(source)<=16384,'candidate size limit');
  candidateSources.set(candidateFile.href,source);
 }
 const candidateSource=candidateSources.get(candidateFile.href);
 const session=randomUUID(),requestId=randomUUID();
 const r=spawnSync(process.execPath,['--input-type=module','-e',workerSource],{
  cwd:dirname(candidatePath),input:JSON.stringify({version:1,session,requestId,fn,calls,candidateFile:candidateFile.href,candidateSource}),
  encoding:'utf8',stdio:['pipe','pipe','pipe','pipe'],timeout:3000,maxBuffer:65536,
  env:{PATH:process.env.PATH,LANG:'C',HOME:'/nonexistent'}});
 assert.ifError(r.error);assert.equal(r.signal,null,'candidate evaluation timed out');assert.equal(r.status,0,'candidate evaluation exited unsuccessfully');
 assert.equal(r.stdout,'','candidate stdout is outside the value protocol');assert.equal(r.stderr,'','candidate stderr is outside the value protocol');
 const frames=(r.output[3]??'').split('\n');assert.equal(frames.length,2,'one framed response is required');assert.equal(frames[1],'');
 const message=JSON.parse(frames[0]);assert.deepEqual(Object.keys(message).sort(),['requestId','session','values','version']);
 assert.equal(message.version,1);assert.equal(message.session,session);assert.equal(message.requestId,requestId);
 assert.equal(message.values?.length,calls.length);for(const value of message.values)assert.ok(typeof value==='number'&&Number.isFinite(value),'candidate must return finite numeric values');
 return message.values;
}
