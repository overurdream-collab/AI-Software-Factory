import {randomUUID,createHash} from 'node:crypto';
import {constants,openSync,closeSync,fstatSync,realpathSync,lstatSync,mkdirSync,writeFileSync,readFileSync,renameSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve,join,sep} from 'node:path';

const hash=x=>createHash('sha256').update(x).digest('hex');
const uuid=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x);
const exists=path=>{try{return lstatSync(path);}catch(e){if(e.code==='ENOENT')return null;throw e;}};
const identity=st=>({dev:String(st.dev),ino:String(st.ino)});
const matches=(st,id)=>String(st.dev)===id.dev&&String(st.ino)===id.ino;
const validTime=n=>Number.isSafeInteger(n)&&n>=0;
function leaseLive(s,r,now){
 const task=s.tasks.find(t=>t.id===r.taskId&&t.attemptId===r.attemptId);
 return !!task&&((task.state==='running'&&task.worker===r.owner&&task.token===r.leaseToken&&task.expiresAt>now)||
  (task.state==='review'&&task.reviewOwner===r.owner&&task.reviewToken===r.leaseToken&&task.reviewExpiresAt>now));
}
function marker(r){return JSON.stringify({version:1,id:r.id,taskId:r.taskId,attemptId:r.attemptId,owner:r.owner,kind:r.kind});}
function rootHandle(r,allowedRoots){
 if(!allowedRoots.some(root=>resolve(root)===root&&(r.root===root||r.root.startsWith(root+sep)))||resolve(r.root)!==r.root||realpathSync(r.root)!==r.root)throw Error('unauthorized workspace root');
 const st=lstatSync(r.root);
 if(!st.isDirectory()||st.isSymbolicLink()||!matches(st,r.rootIdentity))throw Error('workspace root identity changed');
 const fd=openSync(r.root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 if(!matches(fstatSync(fd),r.rootIdentity)){closeSync(fd);throw Error('workspace root identity changed');}
 // Linux descriptor-relative paths keep a renamed/replaced parent from redirecting deletion.
 return {fd,path:'/proc/self/fd/'+fd,close:()=>closeSync(fd)};
}
function boundRecord(r){
 if(!uuid(r.id)||!['checkout','stage'].includes(r.kind)||r.name!=='factory-workspace-'+r.id||r.path!==join(r.root,r.name,'content'))throw Error('invalid workspace identity');
 if(r.quarantine&&r.quarantine!=='.factory-cleanup-'+r.id)throw Error('invalid workspace quarantine');
}
function directory(r,handle){
 boundRecord(r);const path=join(handle.path,r.quarantine??r.name),st=exists(path);
 if(!st)return null;
 if(!st.isDirectory()||st.isSymbolicLink()||(r.identity&&!matches(st,r.identity)))throw Error('workspace directory identity changed');
 const ownerPath=join(path,'.owner.json'),ownerStat=lstatSync(ownerPath);
 if(!ownerStat.isFile()||ownerStat.isSymbolicLink()||ownerStat.size>4096||readFileSync(ownerPath,'utf8')!==marker(r))throw Error('workspace ownership marker mismatch');
 const content=exists(join(path,'content'));
 if(content&&(!content.isDirectory()||content.isSymbolicLink()))throw Error('workspace content identity changed');
 return {path,identity:identity(st)};
}
function artifactEvidence(r,serialized){
 const a=JSON.parse(serialized);
 if(a.taskId!==r.taskId||a.attemptId!==r.attemptId||typeof a.patch!=='string'||hash(a.patch)!==a.patchSha256)throw Error('workspace artifact mismatch');
 return {kind:'repository-artifact',artifact:serialized,artifactSha256:hash(serialized),patchSha256:a.patchSha256};
}
function capture(r,path,artifact,reason){
 if(artifact)return artifactEvidence(r,artifact);
 if(r.kind==='checkout'&&r.baseCommit&&r.allowedPaths?.length){
  try{
   const patch=execFileSync('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','core.autocrlf=false','diff','--binary','--no-ext-diff','--no-textconv',r.baseCommit,'--',...r.allowedPaths],
    {cwd:join(path,'content'),encoding:'utf8',timeout:10000,maxBuffer:262144,env:{PATH:process.env.PATH,HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',LC_ALL:'C'},stdio:['ignore','pipe','ignore']});
   return {kind:'interrupted-patch',patch,patchSha256:hash(patch),reason};
  }catch(error){
   if(error.code==='ENOBUFS'||error.code==='ETIMEDOUT'||exists(join(path,'content','.git','index')))throw Error('workspace evidence capture failed');
   // An interrupted clone may not have a usable Git index yet.
   return {kind:'incomplete-checkout',reason:'checkout-not-ready',cleanupReason:reason};
  }
 }
 return {kind:'disposable-stage',reason};
}

// Registration commits before creation. The second short synchronous critical
// section fences late creators against expiration/reconciliation; it has no awaits
// or external service calls. The durable JSON payload needs no SQL schema change.
export async function createRegisteredWorkspace({root,workspaceContext,kind='checkout',baseCommit}){
 const {store,taskId,attemptId,leaseToken,owner,clock=Date.now}=workspaceContext??{};
 if(!store||!taskId||!attemptId||!leaseToken||!owner||!['checkout','stage'].includes(kind))throw Error('workspace lease context required');
 const parent=resolve(root);
 if(realpathSync(parent)!==parent)throw Error('symlink workspace root');
 const rootStat=lstatSync(parent);if(!rootStat.isDirectory()||rootStat.isSymbolicLink())throw Error('invalid workspace root');
 const id=randomUUID(),name='factory-workspace-'+id;
 const r={version:1,id,kind,taskId,attemptId,leaseToken,owner,root:parent,rootIdentity:identity(rootStat),name,path:join(parent,name,'content'),baseCommit,status:'reserved',createdAt:clock()};
 await store.transact(s=>{
  if(!validTime(r.createdAt)||!leaseLive(s,r,r.createdAt))throw Error('stale workspace lease');
  const spec=s.specs?.[taskId];r.allowedPaths=spec?.allowedPaths?[...spec.allowedPaths]:[];
  if(baseCommit&&spec&&baseCommit!==spec.baseCommit)throw Error('workspace base mismatch');
  s.workspaceRegistry??=[];s.workspaceRegistry.push(r);
 });
 await store.transact(s=>{
  const row=s.workspaceRegistry.find(x=>x.id===id);
  if(!row||row.status!=='reserved'||!leaseLive(s,row,clock()))throw Error('stale workspace creation');
  const h=rootHandle(row,[parent]);
  try{
   const container=join(h.path,name);mkdirSync(container,{mode:0o700});
   writeFileSync(join(container,'.owner.json'),marker(row),{mode:0o600,flag:'wx',flush:true});
   mkdirSync(join(container,'content'),{mode:0o700});
   row.identity=identity(lstatSync(container));row.status='active';row.createdConfirmedAt=clock();
  }finally{h.close();}
 });
 return {workspace:r.path,workspaceId:id,cleanup:options=>cleanupRegisteredWorkspace({...options,store,id,allowedRoots:[parent],clock,ownerContext:workspaceContext})};
}

export async function cleanupRegisteredWorkspace({store,id,allowedRoots,clock=Date.now,ownerContext,artifact,reason='expired-attempt'}){
 if(!uuid(id)||!Array.isArray(allowedRoots))throw Error('invalid workspace cleanup');
 let candidate;
 await store.transact(s=>{
  const r=s.workspaceRegistry?.find(x=>x.id===id);
  if(!r||r.status==='cleaned')return;
  const now=clock();if(!validTime(now))throw Error('invalid cleanup time');
  const live=leaseLive(s,r,now);
  if(ownerContext){
   if(ownerContext.taskId!==r.taskId||ownerContext.attemptId!==r.attemptId||ownerContext.owner!==r.owner||ownerContext.leaseToken!==r.leaseToken||!live)throw Error('stale workspace cleanup owner');
  }else if(live)return;
  const h=rootHandle(r,allowedRoots);
  try{
   const d=directory(r,h);
   // Keep a missing preregistration visible: a future late creator must still
   // fail its durable lease check, and future reconciliation must not forget it.
   if(!d){r.lastMissingAt=now;return;}
   if(!r.quarantine){renameSync(d.path,join(h.path,'.factory-cleanup-'+r.id));r.quarantine='.factory-cleanup-'+r.id;r.identity=d.identity;}
   r.status='quarantined';r.quarantinedAt??=now;
   const t=s.tasks.find(t=>t.id===r.taskId&&t.attemptId===r.attemptId);
   let currentArtifact=artifact;
   if(currentArtifact===undefined&&t?.artifact){
    try{
     const prior=JSON.parse(t.artifact);
     if(prior.taskId===r.taskId&&prior.attemptId===r.attemptId)currentArtifact=t.artifact;
    }catch{/* An earlier legacy artifact cannot describe this attempt. */}
   }
   candidate={...structuredClone(r),artifact:currentArtifact};
  }finally{h.close();}
 });
 if(!candidate)return {id,status:'preserved'};
 const h=rootHandle(candidate,allowedRoots);let evidence;
 try{
  const d=directory(candidate,h);if(!d)throw Error('quarantined workspace missing');
  evidence=capture(candidate,d.path,candidate.artifact,reason);
 }finally{h.close();}
 // Evidence commits before destructive deletion, including complete patch bytes
 // when available. A crash after quarantine resumes at this same durable record.
 await store.transact(s=>{const r=s.workspaceRegistry.find(x=>x.id===id);if(r.status!=='quarantined')throw Error('workspace cleanup changed');r.cleanupEvidence=evidence;r.evidenceSavedAt=clock();});
 await store.transact(s=>{
  const r=s.workspaceRegistry.find(x=>x.id===id);
  if(r.status!=='quarantined'||!r.cleanupEvidence)throw Error('workspace evidence missing');
  if(leaseLive(s,r,clock())&&!ownerContext)throw Error('workspace became live');
  const handle=rootHandle(r,allowedRoots);
  try{
   const d=directory(r,handle);if(d)rmSync(d.path,{recursive:true,force:false});
   r.status='cleaned';r.cleanedAt=clock();
  }finally{handle.close();}
 });
 return {id,status:'cleaned',evidenceKind:evidence.kind};
}

export async function reconcileWorkspaces({store,allowedRoots,clock=Date.now}){
 const ids=await store.transact(s=>(s.workspaceRegistry??[]).filter(r=>r.status!=='cleaned'&&!leaseLive(s,r,clock())).map(r=>r.id));
 const results=[];
 for(const id of ids){
  try{results.push(await cleanupRegisteredWorkspace({store,id,allowedRoots,clock}));}
  catch{results.push({id,status:'blocked',reason:'workspace-identity-or-evidence-check-failed'});}
 }
 return results;
}
