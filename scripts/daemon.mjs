import {resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdir,writeFile,rename,access,appendFile,stat} from 'node:fs/promises';
import {runDaemon} from '../src/daemon.mjs';
import {createReconciler} from '../src/reconciler.mjs';

// Operator-owned config, outside any candidate checkout.
const configPath=process.env.FACTORY_RUNTIME_CONFIG;
const progressPath=process.env.FACTORY_PROGRESS_PATH;
if(!configPath||!progressPath)throw Error('trusted runtime config and progress path required');
const config=await import(pathToFileURL(resolve(configPath)).href);
if(typeof config.createRuntime!=='function')throw Error('createRuntime export required');
const controller=new AbortController();
const stop=()=>controller.abort(Error('service shutdown'));
process.once('SIGTERM',stop);process.once('SIGINT',stop);
const runtime=await config.createRuntime({signal:controller.signal});
if(runtime.mode!=='execution-review-only'&&typeof runtime.deliver!=='function'){
 await runtime.close?.();
 throw Error('end-to-end runtime requires a trusted delivery adapter');
}
const progress=resolve(progressPath);
await mkdir(dirname(progress),{recursive:true,mode:0o700});
const journal=progress+'.jsonl';
const logBudget=runtime.maxProgressLogBytes??16*1024*1024;
if(!Number.isSafeInteger(logBudget)||logBudget<1024)throw Error('invalid progress log budget');
let lastSignature,lastJournalAt=0,logBytes=0;
try{logBytes=(await stat(journal)).size;}catch(e){if(e.code!=='ENOENT')throw e;}
const retain=async row=>{
 const signature=JSON.stringify({state:row.state,states:row.states,deliveryStates:row.deliveryStates,progress:row.progress});
 if(signature===lastSignature&&Date.now()-lastJournalAt<60000)return;
 const line=JSON.stringify(row)+'\n',bytes=Buffer.byteLength(line);
 if(logBytes+bytes>logBudget)throw Error('progress log budget exceeded');
 await appendFile(journal,line,{mode:0o600});logBytes+=bytes;
 lastSignature=signature;lastJournalAt=Date.now();
};
const record=async data=>{
 const temporary=progress+'.'+process.pid+'.tmp';
 await writeFile(temporary,JSON.stringify({version:1,pid:process.pid,...data})+'\n',{mode:0o600});
 await rename(temporary,progress);
};
try{
 await runtime.preflight?.();
 await record({state:'starting',mode:runtime.mode??'end-to-end',at:Date.now()});
 const dockerReconcile=createReconciler({store:runtime.store,resourceApi:runtime.resourceApi});
 const reconcile=async()=>{
  await dockerReconcile();
  if(runtime.workspaceRoots){
   const {reconcileWorkspaces}=await import('../src/workspace-registry.mjs');
   const cleaned=await reconcileWorkspaces({store:runtime.store,allowedRoots:runtime.workspaceRoots});
   if(cleaned.some(r=>r.status==='blocked'))throw Error('workspace cleanup requires reconciliation');
  }
 };
 const stopRequested=async()=>{
  if(await runtime.stopRequested?.())return true;
  if(!process.env.FACTORY_STOP_PATH)return false;
  try{await access(resolve(process.env.FACTORY_STOP_PATH));return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}
 };
 const result=await runDaemon({...runtime,signal:controller.signal,reconcile,stopRequested,onProgress:async data=>{
  const row={state:'running',mode:runtime.mode??'end-to-end',...data};
  await record(row);
  await retain(row);
 }});
 await reconcile();
 const final={state:'stopped',at:Date.now(),...result};
 await record(final);await retain(final);
}finally{
 await runtime.close?.();
 process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);
}
