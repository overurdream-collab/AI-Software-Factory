// Public diagnostics use an explicit vocabulary. Never forward raw model output,
// task content, command lines, paths, checkpoints, error strings or credentials.
const provider=new Set(['provider-timeout','provider-unavailable','provider-http-error','provider-missing-response','provider-response-error','provider-response-too-large','provider-invalid-json','provider-incomplete-generation','provider-invalid-candidate','provider-invalid-request','provider-invalid-config']);
const failure=new Set([...provider,'execution-error','repair-not-accepted',
 'pinned-checkout-unavailable','runtime-unavailable','runtime-interrupted','browser-acceptance-failed',
 'acceptance-evidence-missing','docker-image-unavailable','ollama-model-unavailable','wrong-repository',
 'revision-missing','setup-required','reconcile-required','busy','invalid-intent']);
export const providerFailureReason=value=>provider.has(value)?value:null;
export const codingFailureReason=value=>failure.has(value)?value:null;
