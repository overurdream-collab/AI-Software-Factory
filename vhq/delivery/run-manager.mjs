import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join,isAbsolute} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {openManager} from '../manager/manager.mjs';
import {openWorkOrders} from '../operations/orders.mjs';
import {openAssurance} from '../assurance/service.mjs';
import {codingFailureReason,codingProgress} from '../assurance/coding-reasons.mjs';
import {createCodingDispatch} from '../assurance/coding-dispatch.mjs';
import {createManagerPreflight} from '../operations/readiness.mjs';
import {createDeliveryCallback} from './bridge.mjs';
import {git} from '../../src/workspace.mjs';

const phase=process.argv[2],repositoryPath=resolve('.'),stateRoot=process.env.FACTORY_STATE_ROOT;
if(!['generate','deliver'].includes(phase)||!isAbsolute(stateRoot??''))throw Error('use generate or deliver with absolute FACTORY_STATE_ROOT');
if(phase==='generate'&&(process.env.GITHUB_TOKEN||process.env.FACTORY_GITHUB_TOKEN))throw Error('generation must run without a GitHub writer credential');
if(phase==='deliver'&&!process.env.GITHUB_TOKEN)throw Error('trusted delivery credential required');
await mkdir(stateRoot,{recursive:true,mode:0o700});
const revision=(await git(repositoryPath,['rev-parse','HEAD'])).trim();
const requestPath=join(stateRoot,'manager-request.json');
let request;
try{request=JSON.parse(await readFile(requestPath,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
if(phase==='generate'){
 if(request)throw Error('generation request already exists; reconcile its delivery instead of regenerating');
 if(typeof process.env.FACTORY_BRIEF!=='string'||!process.env.FACTORY_BRIEF.trim())throw Error('one owner brief required');
 request={version:1,orderId:randomUUID(),brief:process.env.FACTORY_BRIEF,sourceRevision:revision,baseBranch:process.env.GITHUB_REF_NAME,
  imageDigest:process.env.VHQ_CODING_IMAGE_DIGEST};
 if(!request.baseBranch||!/^sha256:[a-f0-9]{64}$/.test(request.imageDigest??''))throw Error('trusted branch and verification image required');
 await writeFile(requestPath,JSON.stringify(request,null,2)+'\n',{mode:0o600,flag:'wx'});
}else if(!request||request.sourceRevision!==revision)throw Error('delivery must restore the exact generation source and request');
const dispatch=createCodingDispatch({repositoryPath,imageDigest:request.imageDigest,sourceRevision:revision,
 baseBranch:request.baseBranch,evidenceRoot:join(stateRoot,'checkpoints')});
const assurance=openAssurance({repositoryPath,databasePath:join(stateRoot,'assurance.sqlite'),dispatch});
const orders=openWorkOrders({databasePath:join(stateRoot,'orders.sqlite'),assurance,autoTick:false});
const manager=openManager({databasePath:join(stateRoot,'manager.sqlite'),orders,assurance,autoTick:false,
 preflight:createManagerPreflight({assurance,buildImage:request.imageDigest}),
 delivery:createDeliveryCallback({repositoryPath,token:phase==='deliver'?process.env.GITHUB_TOKEN:undefined,runId:process.env.GITHUB_RUN_ID})});
const deadline=Date.now()+(phase==='generate'?40:12)*60*1000;
try{
 const submitted=phase==='generate'?manager.submit(request.orderId,request.brief,'build-delivery'):manager.reconcileDelivery(request.orderId);
 if(submitted?.error)throw Error('manager request rejected: '+submitted.error);
 let previous='';
 while(Date.now()<deadline){
  orders.tick();manager.tick();
  const order=manager.get(request.orderId);
  if(!order)throw Error('manager order missing');
  const steps=order.execution?.steps??[];
  const buildStep=steps.find(x=>x.task==='build-pilot'&&['failed','blocked'].includes(x.state));
  const buildOrder=buildStep&&orders.get(buildStep.orderId);
  const worker=buildOrder?.jobId?assurance.getJob(buildOrder.jobId)?.result:null;
  const workerReason=codingFailureReason(worker?.reason),workerProgress=codingProgress(worker?.progress);
  const state=JSON.stringify({state:order.state,steps:steps.map(x=>({task:x.task,state:x.state})),reason:order.reason,workerReason,workerProgress});
  if(state!==previous){console.log(state);previous=state;}
  if(['completed','blocked','failed'].includes(order.state)){
   const receipt=order.execution?.receipt;
   const status=order.state==='completed'&&receipt?.status==='delivered'?'delivered':
    order.reason==='accepted-awaiting-delivery'?'accepted-awaiting-delivery':order.state;
   const sanitized={version:1,orderId:request.orderId,sourceRevision:revision,status,reason:order.reason,workerReason,workerProgress,
    delivery:receipt?.delivery??null,candidateTree:receipt?.candidateTree??null,artifactSha256:receipt?.artifactSha256??null,
    independentAccepted:receipt?.independentAccepted===true,tests:receipt?.tests??null,merged:false,
    continuous24HoursVerified:false};
   await writeFile(join(stateRoot,phase+'-result.json'),JSON.stringify(sanitized,null,2)+'\n',{mode:0o600});
   if(phase==='generate'&&status==='accepted-awaiting-delivery'||phase==='deliver'&&status==='delivered')break;
   throw Error('manager did not reach the required '+phase+' state: '+status);
  }
  await delay(250);
 }
 if(Date.now()>=deadline)throw Error('manager orchestration deadline exceeded');
}finally{
 // Close only after the terminal receipt. A failed runtime keeps its private state
 // for reconciliation; no raw database or lease is an uploadable artifact.
 manager.close();orders.close();assurance.close();
}
