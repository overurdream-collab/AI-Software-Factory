import assert from 'node:assert/strict';
import test from 'node:test';
import {runBoundedPilot} from '../scripts/bounded-pilot.mjs';

test('keeps the same task through bounded execution and review retries',async()=>{
 let clock=50, task={state:'queued',id:'stable'}, calls=0;
 const remaining=[];
 const result=await runBoundedPilot({budgetMs:100,maxTicks:5,now:()=>clock,readTask:()=>task,tick:async left=>{
  remaining.push(left);
  clock+=20;
  assert.equal(task.id,'stable');
  if(++calls===1)return {state:'execution-error'};
  if(calls===2){task.state='review';throw Error('transient verifier');}
  assert.equal(task.state,'review');
  task.state='accepted';
  return {state:'accepted'};
 }});
 assert.deepEqual(remaining,[100,80,60]);
 assert.equal(result.state,'accepted');
});

test('stops on durable block and does not burn the remaining attempt budget',async()=>{
 let task={state:'queued'}, attempts=0;
 const result=await runBoundedPilot({budgetMs:100,maxTicks:7,readTask:()=>task,tick:async()=>{
  attempts++;task.state='blocked';return {state:'blocked'};
 }});
 assert.equal(attempts,1);assert.equal(result.state,'blocked');
});

test('does not extend the wall-clock budget or retry an actively leased review',async()=>{
 let time=10, calls=0;
 assert.equal((await runBoundedPilot({budgetMs:10,maxTicks:4,now:()=>time,readTask:()=>({state:'queued'}),tick:async()=>{
  calls++;time=20;return {state:'execution-error'};
 }})).state,'budget-exhausted');
 assert.equal(calls,1);
 await assert.rejects(runBoundedPilot({budgetMs:100,maxTicks:4,readTask:()=>({state:'review',reviewToken:'in-use'}),tick:async()=>{throw Error('active review');}}),/active review/);
});
