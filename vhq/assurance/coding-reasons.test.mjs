import test from 'node:test';
import assert from 'node:assert/strict';
import {codingFailureReason,providerFailureReason} from './coding-reasons.mjs';

test('reports distinguish bounded provider and independent browser failures',()=>{
 assert.equal(providerFailureReason('provider-timeout'),'provider-timeout');
 assert.equal(codingFailureReason('browser-acceptance-failed'),'browser-acceptance-failed');
 assert.equal(providerFailureReason('browser-acceptance-failed'),null);
});
test('free-form runtime details never reach a public receipt',()=>{
 for(const value of ['provider-timeout: /private/state','Sensitive runtime details', {reason:'provider-timeout'},null]){
  assert.equal(codingFailureReason(value),null);
  assert.equal(providerFailureReason(value),null);
 }
});

test('public progress includes only bounded counts and approved check numbers',async()=>{
 const {codingProgress}=await import('./coding-reasons.mjs');
 const good={attempted:3,candidates:5,elapsedMs:123,failedCases:[3,1,3]};
 assert.deepEqual(codingProgress({...good,internal:'omit me'}),{attempted:3,candidates:5,elapsedMs:123,failedCases:[1,3]});
 for(const x of [{attempted:11},{failedCases:[8]},{elapsedMs:-1},{candidates:'5'}]){
  assert.equal(codingProgress({...good,...x}),null);
 }
});
