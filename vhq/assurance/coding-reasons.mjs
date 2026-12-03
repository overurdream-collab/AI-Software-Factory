// Public diagnostics use an explicit vocabulary. Never forward raw model output,
// task content, command lines, paths, checkpoints, error strings or credentials.
const provider=new Set(['provider-timeout','provider-unavailable','provider-http-error','provider-missing-response','provider-response-error','provider-response-too-large','provider-invalid-json','provider-incomplete-generation','provider-invalid-candidate','provider-invalid-request','provider-invalid-config']);
const failure=new Set([...provider,'execution-error','repair-not-accepted',
 'pinned-checkout-unavailable','runtime-unavailable','runtime-interrupted','browser-acceptance-failed',
 'acceptance-evidence-missing','docker-image-unavailable','ollama-model-unavailable','wrong-repository',
 'revision-missing','setup-required','reconcile-required','busy','invalid-intent']);
export const providerFailureReason=value=>provider.has(value)?value:null;
export const codingFailureReason=value=>failure.has(value)?value:null;

export function codingProgress(value){
 if(!value||!Number.isInteger(value.attempted)||value.attempted<0||value.attempted>10||
    !Number.isInteger(value.candidates)||value.candidates<0||value.candidates>100||
    !Number.isInteger(value.elapsedMs)||value.elapsedMs<0||value.elapsedMs>3600000||
    !Array.isArray(value.failedCases)||value.failedCases.length>7||
    value.failedCases.some(n=>!Number.isInteger(n)||n<1||n>7))return null;
 return {attempted:value.attempted,candidates:value.candidates,elapsedMs:value.elapsedMs,failedCases:[...new Set(value.failedCases)].sort((a,b)=>a-b)};
}
