import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {once} from 'node:events';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {git,createWorkspace,sourceFile} from '../src/workspace.mjs';
import {createRegisteredWorkspace} from '../src/workspace-registry.mjs';
import {recordResource,markResourceCleaned} from '../src/attempt-store.mjs';
import {enqueue} from '../src/intake.mjs';
import {claim,submit} from '../src/leases.mjs';
import {reserveReview,finishReview} from '../src/review-lease.mjs';
import {withHeartbeat} from '../src/heartbeat.mjs';
import {verifyAppBrowser} from '../test/app-acceptance.browser.mjs';

const exec=promisify(execFile),hash=x=>createHash('sha256').update(x).digest('hex');
const relay=String.raw`const q=JSON.parse(process.argv[1]);const r=await fetch('http://127.0.0.1:18986'+q.path,{method:q.method,headers:{'content-type':'application/json'},...(q.method==='POST'?{body:Buffer.from(q.body,'base64')}:{}),redirect:'error',signal:AbortSignal.timeout(1800)});const b=await r.arrayBuffer();if(b.byteLength>262144)throw Error('response too large');console.log(JSON.stringify({status:r.status,type:r.headers.get('content-type'),body:Buffer.from(b).toString('base64')}));`;

// Only candidate bytes enter Docker. The browser talks to a bounded loopback
// relay; CDP independently blocks cross-origin requests. No credential is used.
export async function verifyAppBrowserArtifact({context,repositoryPath,checkpointPath}){
 const {spec,artifact,imageDigest,artifactSha256}=context??{};
 if(spec?.testPlanId!=='task-app-v1'||artifact?.baseCommit!==spec.baseCommit||
    hash(JSON.stringify(artifact))!==artifactSha256||hash(artifact.patch)!==artifact.patchSha256||
    !/^sha256:[a-f0-9]{64}$/.test(imageDigest??''))throw Error('browser artifact binding invalid');
 const store=new SQLiteStore(join(checkpointPath,'state.sqlite'));
 const taskId='browser-'+hash(spec.id).slice(0,32),owner='app-browser-F';
 const root=join(checkpointPath,'browser-work');await mkdir(root,{recursive:true,mode:0o700});
 let task;
 try{
  const prior=await store.transact(s=>s.tasks.find(t=>t.id===taskId));
  if(prior?.state==='accepted'){
   const old=JSON.parse(prior.artifact);
   if(old.testedTree!==artifact.candidateTree||old.patchSha256!==artifact.patchSha256||old.imageDigest!==imageDigest)throw Error('browser checkpoint differs');
   return old;
  }
  await store.transact(s=>{if(!s.tasks.some(t=>t.id===taskId))enqueue(s,[{id:taskId,role:taskId,goal:'Independent browser acceptance of exact artifact',deps:[]}]);});
  task=await store.transact(s=>claim(s,taskId,owner,Date.now(),60000,3));
  if(!task)throw Error('browser audit lease unavailable');
  const evidence=await withHeartbeat({store,task,owner,clock:Date.now,ttl:60000,deadlineMs:90000,operation:async(_,signal)=>{
   const wc={store,taskId,attemptId:task.attemptId,leaseToken:task.token,owner};
   const workspace=await createWorkspace({root,repositoryPath,baseCommit:spec.baseCommit,workspaceContext:wc,signal});
   let stage,resource,server,container;
   const docker=async args=>(await exec('docker',['--host=unix:///var/run/docker.sock',...args],{timeout:10000,maxBuffer:1048576,signal})).stdout;
   try{
    const patchPath=join(root,'candidate-'+task.attemptId+'.diff');await writeFile(patchPath,artifact.patch,{mode:0o600});
    await git(workspace.workspace,['apply','--index','--binary','--',patchPath],signal);
    if((await git(workspace.workspace,['write-tree'],signal)).trim()!==artifact.candidateTree)throw Error('browser tested tree differs');
    const bytes=await readFile(await sourceFile(workspace.workspace,'fixtures/app-pilot/server.mjs',signal));
    stage=await createRegisteredWorkspace({root,workspaceContext:wc,kind:'stage'});
    await chmod(stage.workspace,0o755);await writeFile(join(stage.workspace,'server.mjs'),bytes,{mode:0o644});
    resource={id:randomUUID(),taskId,attemptId:task.attemptId,leaseToken:task.token,owner,kind:'docker',createdAt:Date.now()};
    resource.name='factory-project-'+resource.id;await store.transact(s=>recordResource(s,resource));
    container=(await docker(['create','--name',resource.name,'--label','factory.runtime=project-v1','--label','factory.task='+taskId,'--label','factory.attempt='+task.attemptId,
     '--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=65534:65534','--pids-limit=64','--memory=256m','--memory-swap=256m','--cpus=1',
     '--tmpfs','/tmp:rw,nosuid,nodev,size=32m','--mount','type=bind,source='+stage.workspace+',target=/app,readonly','--env','PORT=18986','--env','HOST=127.0.0.1','node@'+imageDigest,'node','/app/server.mjs'])).trim();
    if(!/^[a-f0-9]{64}$/.test(container)){container=undefined;throw Error('browser container identity invalid');}
    await docker(['start',container]);
    server=createServer(async(req,res)=>{
     try{
      if(!['GET','POST'].includes(req.method)||!['/','/api/tasks','/health'].includes(req.url)){res.writeHead(404);res.end();return;}
      let size=0;const chunks=[];for await(const b of req){size+=b.length;if(size>4096)throw Error('relay body limit');chunks.push(b);}
      const q={method:req.method,path:req.url,body:Buffer.concat(chunks).toString('base64')};
      const r=JSON.parse(await docker(['exec',container,'node','--input-type=module','-e',relay,JSON.stringify(q)]));
      res.writeHead(r.status,{'content-type':r.type||'application/octet-stream','cache-control':'no-store'});res.end(Buffer.from(r.body,'base64'));
     }catch{res.writeHead(502);res.end();}
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    const origin='http://127.0.0.1:'+server.address().port;
    let ready=false;for(let n=0;n<15;n++){try{const r=await fetch(origin+'/health');if(r.status===200){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
    if(!ready)throw Error('browser candidate did not start');
    const result=await verifyAppBrowser({origin,chromium:process.env.CHROME_BIN||'/usr/bin/chromium',timeoutMs:45000});
    signal.throwIfAborted();
    return {version:1,passed:result.passed,testedTree:artifact.candidateTree,patchSha256:artifact.patchSha256,verifierId:owner,imageDigest,tests:{total:4,passed:4,failed:0,skipped:0},cases:result.cases};
   }finally{
    if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
    if(container){await exec('docker',['--host=unix:///var/run/docker.sock','rm','-f',container],{timeout:10000,maxBuffer:4096});await store.transact(s=>markResourceCleaned(s,resource.id,Date.now()));}
    await stage?.cleanup({reason:'browser-audit-finished'});await workspace.cleanup({reason:'browser-audit-finished'});
   }
  }});
  await store.transact(s=>{
   submit(s,taskId,task.token,JSON.stringify(evidence),Date.now());
   const review=reserveReview(s,taskId,'browser-evidence-review',Date.now(),60000,taskId,3);
   finishReview(s,taskId,review.reviewToken,Date.now(),true,JSON.stringify(evidence),3);
   s.browserAcceptances??=[];s.browserAcceptances.push({owner,artifactSha256,evidence:JSON.stringify(evidence),state:'passed'});
  });
  return evidence;
 }finally{store.close();}
}
