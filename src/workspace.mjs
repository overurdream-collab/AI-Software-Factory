import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,realpath,lstat,rm} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
const exec=promisify(execFile);
export const oid=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
export function safePath(p){
 if(typeof p!=='string'||!p||p.length>512||p.split('/').some(s=>!s||s==='.'||s==='..'||s.toLowerCase()==='.git')||!/^[a-zA-Z0-9_./-]+$/.test(p)||p.startsWith('-')||/^(test|tests|__tests__|scripts|\.github|docs\/evidence)(\/|$)/i.test(p)||/\.(test|spec)\./i.test(p))throw Error('forbidden path');
 return p;
}
export async function git(cwd,args,signal){
 signal?.throwIfAborted();
 const {stdout}=await exec('git',['-c','core.hooksPath=/dev/null','-c','core.autocrlf=false','-c','core.fsmonitor=false',...args],{cwd,signal,timeout:30000,maxBuffer:4*1024*1024,env:{PATH:process.env.PATH,HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',LC_ALL:'C'}});
 return stdout;
}
export async function sourceFile(workspace,path,signal){
 safePath(path); const entry=await git(workspace,['ls-files','--stage','--',path],signal);
 if(!/^100(?:644|755) [a-f0-9]{40} 0\t/.test(entry)||entry.trimEnd().split('\n').length!==1)throw Error('not a tracked regular file');
 let current=workspace;
 for(const part of path.split('/')){current=join(current,part);const st=await lstat(current);if(st.isSymbolicLink())throw Error('symlink');}
 if(!(await lstat(current)).isFile()||!(await realpath(current)).startsWith(workspace+sep))throw Error('outside workspace');
 return current;
}
export async function createWorkspace({root,repositoryPath,baseCommit,signal,workspaceContext}){
 if(!oid(baseCommit))throw Error('invalid base commit');
 const parent=await realpath(root),repo=await realpath(repositoryPath);
 const registered=workspaceContext?await (await import('./workspace-registry.mjs')).createRegisteredWorkspace({root:parent,workspaceContext,kind:'checkout',baseCommit}):null;
 const workspace=registered?.workspace??await mkdtemp(join(parent,'worker-'));
 const cleanup=registered?.cleanup??(()=>rm(workspace,{recursive:true,force:true}));
 try{
  await git(workspace,['clone','--no-local','--no-checkout','--',repo,'.'],signal);
  await git(workspace,['checkout','--detach',baseCommit],signal);
  if((await git(workspace,['rev-parse','HEAD'],signal)).trim()!==baseCommit)throw Error('base mismatch');
  if(await git(workspace,['status','--porcelain'],signal))throw Error('dirty checkout');
  return {workspace,cleanup,...(registered?{workspaceId:registered.workspaceId}:{})};
 }catch(e){await cleanup({reason:'checkout-failed'});throw e;}
}

// Export only tracked regular files into a disposable, read-only-mount staging directory.
// Keep the private Git checkout and its metadata outside the container.
export async function stageProject(workspace,signal,workspaceContext){
 const {mkdir,chmod,copyFile}=await import('node:fs/promises');
 const {dirname}=await import('node:path');
 const parent=await realpath(workspaceContext?.root??dirname(workspace));
 const registered=workspaceContext?await (await import('./workspace-registry.mjs')).createRegisteredWorkspace({root:parent,workspaceContext,kind:'stage'}):null;
 const stage=registered?.workspace??await mkdtemp(join(parent,'sandbox-'));
 const cleanup=registered?.cleanup??(()=>rm(stage,{recursive:true,force:true}));
 try{
  const entries=(await git(workspace,['ls-files','--stage','-z'],signal)).split('\0').filter(Boolean);
  if(!entries.length||entries.length>2000)throw Error('invalid pilot tree size');
  let bytes=0;
  for(const entry of entries){
   signal?.throwIfAborted();
   const match=/^(100644|100755) [a-f0-9]{40} 0\t([a-zA-Z0-9_./-]+)$/.exec(entry);
   if(!match)throw Error('unsupported staged file');
   const p=match[2];
   if(p.split('/').some(s=>!s||s==='.'||s==='..'||s.toLowerCase()==='.git'||/^\.env(?:\.|$)/i.test(s)||/^(?:id_rsa|id_ed25519|credentials(?:\.|$)|\.npmrc|\.netrc)$/i.test(s))||/\.(pem|key|p12|pfx)$/i.test(p))throw Error('unsafe staged path');
   let from=workspace;
   for(const part of p.split('/')){from=join(from,part);if((await lstat(from)).isSymbolicLink())throw Error('staging symlink');}
   const st=await lstat(from);if(!st.isFile()||!(await realpath(from)).startsWith(workspace+sep))throw Error('invalid staged file');
   bytes+=st.size;if(bytes>32*1024*1024)throw Error('staging size limit');
   const target=join(stage,p);
   await mkdir(dirname(target),{recursive:true,mode:0o755});
   // Every staging directory is traversable by the unprivileged container,
   // including on hosts whose default umask is 0077.
   let directory=dirname(target);
   while(directory!==stage){await chmod(directory,0o755);directory=dirname(directory);}
   await copyFile(from,target);
   await chmod(target,match[1]==='100755'?0o755:0o644);
  }
  await chmod(stage,0o755);
  return {workspace:stage,cleanup,...(registered?{workspaceId:registered.workspaceId}:{})};
 }catch(error){await cleanup({reason:'staging-failed'});throw error;}
}
