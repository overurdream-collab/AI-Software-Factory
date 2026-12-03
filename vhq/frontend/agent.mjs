import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {frontendProfile} from './profiles.mjs';

export const modelPin=Object.freeze({name:'qwen2.5-coder:7b',digest:'dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364'});
const imageId=/^sha256:[a-f0-9]{64}$/;
const sha=x=>createHash('sha256').update(x).digest('hex');
const exec=promisify(execFile);
const result=(profile,status,summary,extra={})=>({agent:'frontend',profile,status,summary,...extra});

async function jsonBounded(response,limit){
 if(!response.ok||!response.body)throw Error('response-unavailable');
 const chunks=[];let size=0;
 for await(const c of response.body){size+=c.byteLength;if(size>limit)throw Error('response-too-large');chunks.push(Buffer.from(c));}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function localFrontendModel(fetchImpl=fetch){
 return async ({goal,feedback})=>{
  const tags=await jsonBounded(await fetchImpl('http://127.0.0.1:11434/api/tags',{redirect:'error',signal:AbortSignal.timeout(5000)}),262144);
  if(!tags.models?.some(m=>(m.name===modelPin.name||m.model===modelPin.name)&&m.digest===modelPin.digest))throw Error('model-not-verified');
  const r=await jsonBounded(await fetchImpl('http://127.0.0.1:11434/api/generate',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(285000),headers:{'content-type':'application/json'},
   body:JSON.stringify({model:modelPin.name,stream:false,format:'json',options:{temperature:0,num_predict:1350},
    system:'You are a frontend engineer. Return a JSON object containing one string candidate with complete source. Do not emit instructions, tests, tool calls, or extraneous text.',
    prompt:goal+(feedback?'\nIndependent test feedback: '+feedback:'')})
  }),196608);
  if(r.done!==true||typeof r.response!=='string')throw Error('incomplete-generation');
  const parsed=JSON.parse(r.response);
  if(Object.keys(parsed??{}).length!==1||typeof parsed.candidate!=='string')throw Error('invalid-generation');
  return parsed.candidate;
 };
}

export function scopedSource(profile,source){
 if(typeof source!=='string'||Buffer.byteLength(source)>13000||!source.trim()||source.includes('\0'))return false;
 if(profile==='react'){
  if(!/\bexport\s+(?:function|const)\s+StatusBadge\b/.test(source)||/\b(?:eval|Function|process|require|fetch|window|document|XMLHttpRequest|Worker|WebSocket|dangerouslySetInnerHTML)\b|\bimport\s*\(/.test(source))return false;
  for(const m of source.matchAll(/\b(?:from\s*|import\s*)['"]([^'"]+)['"]/g))if(m[1]!=='react')return false;
  return true;
 }
 if(profile==='flutter'){
  const imports=[...source.matchAll(/\bimport\s+['"]([^'"]+)['"]/g)].map(m=>m[1]);
  return imports.length===1&&imports[0]==='package:flutter/material.dart'&&
    !/\b(?:part|export|MethodChannel|Process|HttpClient|Socket|Isolate|dart:io)\b/.test(source)&&
    /\bclass\s+StatusBadge\b/.test(source)&&/\benum\s+BadgeStatus\b/.test(source);
 }
 return false;
}

async function withDocker({profile,image,source,preflight=false}){
 if(typeof image!=='string'||!imageId.test(image))return {status:'blocked',reason:'image-not-configured'};
 const root=await mkdtemp(join(tmpdir(),'vhq-ui-check-')),name='vhq-ui-'+randomUUID();
 try{
  const cfg=join(root,'docker-config'),dir=join(root,'input');
  await mkdir(cfg);await mkdir(dir,{mode:0o755});
  const env={};
  for(const k of ['PATH','Path','SystemRoot','WINDIR','ComSpec','PATHEXT','TMP','TEMP','TMPDIR'])if(process.env[k])env[k]=process.env[k];
  Object.assign(env,{HOME:root,USERPROFILE:root,DOCKER_CONFIG:cfg,DOCKER_HOST:process.platform==='win32'?'npipe:////./pipe/docker_engine':'unix:///var/run/docker.sock'});
  const docker=(args,timeout=20000)=>exec('docker',args,{env,timeout,maxBuffer:196608,windowsHide:true});
  try{const {stdout}=await docker(['image','inspect','--format','{{.Id}}',image]);if(stdout.trim()!==image)return {status:'blocked',reason:'image-id-mismatch'};}
  catch{return {status:'blocked',reason:'local-image-unavailable'};}
  if(preflight)return {status:'pass'};
  await writeFile(join(dir,profile.filename),source,{flag:'wx',mode:0o644});
  const args=['run','--rm','--name',name,'--pull=never','--network=none','--cap-drop=ALL','--security-opt=no-new-privileges','--user=65534:65534',
   '--memory=2g','--cpus=2','--pids-limit=150','--tmpfs','/work:rw,nosuid,nodev,mode=1777,size=384m',
   '--tmpfs','/tmp:rw,nosuid,nodev,mode=1777,size=192m','--mount','type=bind,source='+dir+',target=/candidate,readonly',
   '--entrypoint','/bin/sh',image,'/fixture/verify.sh'];
  try{
   const {stdout}=await docker(args,150000);
   const proof='VHQ_FRONTEND_F_PASS '+profile.testPlan+' '+profile.minimumTests;
   if(stdout.trimEnd().split('\n').at(-1)!==proof)return {status:'fail',reason:'verification-evidence-missing'};
   return {status:'pass',profile:profile.id,plan:profile.testPlan,sourceDigest:sha(source),runtime:'docker-offline',tests:profile.minimumTests,imageId:image};
  }catch(error){
   const stdout=String(error?.stdout??'');
   const scriptStarted=stdout.includes('VHQ_FRONTEND_F_START '+profile.testPlan);
   if(!scriptStarted||error?.killed||error?.code===125||error?.code===126||error?.code===127)return {status:'blocked',reason:'verifier-unavailable'};
   return {status:'fail',reason:'framework-check-failed',diagnostics:[...new Set([...stdout.matchAll(/^VHQ_FRONTEND_DIAG (TS[0-9]{4}|CASE-[1-4])$/gm)].map(m=>m[1]))].slice(0,8)};
  }finally{await docker(['rm','-f',name],5000).catch(()=>{});}
 }finally{await rm(root,{recursive:true,force:true}).catch(()=>{});}
}
export async function verifyFrontendSource({framework,image,source}){
 const profile=frontendProfile(framework);
 if(!profile||!scopedSource(framework,source))return {status:'fail',reason:'invalid-scope'};
 return withDocker({profile,image,source});
}
export function attestFrontend(profile,source,evidence,image){
 return evidence?.status==='pass'&&evidence.profile===profile.id&&evidence.plan===profile.testPlan&&
  evidence.sourceDigest===sha(source)&&evidence.runtime==='docker-offline'&&evidence.tests===profile.minimumTests&&
  evidence.imageId===image&&imageId.test(image??'');
}
export function createFrontendAgent({images={},generate=localFrontendModel(),verify=withDocker,preflight=withDocker}={}){
 return async framework=>{
  const profile=frontendProfile(framework),image=images[framework];
  if(!profile)return result(framework,'blocked','مسار الواجهات المطلوب غير معتمد.');
  const pre=await preflight({profile,image,preflight:true});
  if(pre?.status!=='pass')return result(framework,'blocked','بيئة فحص الإطار المحلية غير متاحة؛ لم يُشغّل النموذج.',{reason:pre?.reason});
  let feedback='';const attempts=[];
  for(let attempt=1;attempt<=2;attempt++){
   let candidate;
   try{candidate=await generate({goal:profile.goal,feedback});}
   catch{return result(framework,'blocked','لم يتأكد اتصال نموذج Ollama المحلي أو انتهت مهلته. لا يوجد بديل مدفوع.',{reason:'model-unavailable'});}
   if(!scopedSource(framework,candidate)){attempts.push({reason:'source-scope'});feedback='Only the requested component and permitted framework imports. Follow the exact identifiers and the pure UI scope.';continue;}
   const e=await verify({profile,image,source:candidate});
   if(e?.status==='blocked')return result(framework,'blocked','تعذر تشغيل بيئة فحص الإطار؛ لا يوجد قبول.',{reason:e.reason});
   if(attestFrontend(profile,candidate,e,image))return result(framework,'pass','ولّد الوكيل المكوّن واجتاز فحص F المستقل على نفس الملف. لم يُدمج أو يُنشر.',{checks:[{id:e.plan,status:'pass',summary:'نجح فحص الإطار وأربع حالات قبول.'}],evidence:e,patch:candidate,filename:profile.filename});
   const diagnostics=Array.isArray(e?.diagnostics)?e.diagnostics.filter(x=>/^(TS[0-9]{4}|CASE-[1-4])$/.test(x)).slice(0,8):[];
   attempts.push({reason:'framework-check-failed',diagnostics});
   feedback=(diagnostics.length?'Verifier codes: '+diagnostics.join(', ')+'. ':'')+'Type or rendering tests failed. Verify the exact type names, named exports, exact three Arabic labels, RTL and the accessibility contract. Keep implementation compact.';
  }
  return result(framework,'fail','لم يجتز المكوّن فحوص القبول بعد المحاولتين المحددتين؛ لم يُسلَّم.',{attempts});
 };
}
