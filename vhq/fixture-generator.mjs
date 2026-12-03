import {inspectProvider} from './provider-manager.mjs';
// Only public synthetic fixture content; one request, no fallback, no tools.
export function createFreeFixtureGenerator({modelID,env=process.env,fetchImpl=fetch,onEvidence=async()=>{}}){
 if(typeof modelID!=='string'||!modelID.endsWith(':free'))throw Error('free-model-required');
 let attempted=false;
 return async({source,goal,signal})=>{
  if(attempted)throw Error('single-generation-limit');
  if(source!=='export const add = (a, b) => a - b;\n'||goal!=='Repair add so it returns the sum of two numbers. Return only the complete source file.')throw Error('fixture scope rejected');
  signal?.throwIfAborted();
  const status=await inspectProvider('openrouter',{env,fetchImpl});
  if(status.state!=='catalog-verified'||status.freeTier!==true||!status.models.includes(modelID))throw Error('free-account-or-model-unverified');
  signal?.throwIfAborted();attempted=true;
  const deadline=AbortSignal.timeout(60000);
  const res=await fetchImpl('https://openrouter.ai/api/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+env.OPENROUTER_API_KEY,'Content-Type':'application/json'},redirect:'error',signal:signal?AbortSignal.any([signal,deadline]):deadline,body:JSON.stringify({model:modelID,messages:[{role:'user',content:goal+'\n'+source}],max_tokens:512,stream:false,provider:{allow_fallbacks:false,max_price:{prompt:0,completion:0,request:0,image:0,audio:0}},usage:{include:true}})});
  if(!res.ok)throw Error('router-http-'+res.status);
  const raw=await res.text();if(Buffer.byteLength(raw)>262144)throw Error('router-response-limit');
  const d=JSON.parse(raw),c=d.choices?.[0],m=c?.message;
  if(d.error||d.model!==modelID||typeof d.id!=='string'||c?.finish_reason!=='stop'||m?.role!=='assistant'||typeof m.content!=='string'||m.tool_calls?.length||m.function_call||d.usage?.cost!==0)throw Error('router-response-or-cost-unverified');
  const candidate=m.content.trim().replace(/^\x60\x60\x60(?:javascript|js)?\s*\n([\s\S]*?)\n\x60\x60\x60$/,'$1').trim()+'\n';
  // Narrow fixture grammar: no arbitrary candidate execution or tool access.
  if(!/^export const add\s*=\s*\(a,\s*b\)\s*=>\s*a\s*\+\s*b;?\n$/.test(candidate)&&!/^export function add\s*\(a,\s*b\)\s*\{\s*return a\s*\+\s*b;?\s*\}\n$/.test(candidate))throw Error('candidate outside fixture grammar');
  await onEvidence({provider:'openrouter',model:modelID,generationId:d.id,cost:0});
  return candidate;
 };
}
