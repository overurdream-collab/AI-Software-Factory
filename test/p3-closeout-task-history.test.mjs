import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {claim,submit} from '../src/leases.mjs';
import {reserveReview,finishReview} from '../src/review-lease.mjs';

test('recovered accepted task keeps resolved failure in durable history while unclaimed failures remain current',async()=>{
 const root=await mkdtemp(join(tmpdir(),'factory-task-history-'));
 const db=join(root,'state.sqlite');let store=new SQLiteStore(db);
 try{
  await store.transact(s=>s.tasks.push(
   {id:'retry',role:'dev',state:'queued',attempts:0,deps:[]},
   {id:'budget-exhausted',role:'dev',state:'queued',attempts:0,deps:[]}
  ));
  const original=await store.transact(s=>claim(s,'dev','old-worker',10,10,2));
  const blocked=await store.transact(s=>claim(s,'dev','last-worker',11,9,1));
  assert.equal(original.id,'retry');assert.equal(blocked.id,'budget-exhausted');
  // Expiration without a replacement must leave queued and blocked failures current.
  assert.equal(await store.transact(s=>claim(s,'other-role','unrelated',21,100,2)),null);
  let state=await store.transact(s=>structuredClone(s));
  for(const task of state.tasks){assert.equal(task.failure,'lease-expired');assert.equal(task.failureHistory,undefined);}
  assert.equal(state.tasks[0].state,'queued');assert.equal(state.tasks[1].state,'blocked');
  store.close();store=new SQLiteStore(db);
  const recovered=await store.transact(s=>claim(s,'dev','replacement',22,100,2));
  assert.equal(recovered.id,original.id);assert.notEqual(recovered.attemptId,original.attemptId);
  assert.equal(Object.hasOwn(recovered,'failure'),false);
  assert.deepEqual(recovered.failureHistory,[{failure:'lease-expired',resolvedAt:22,attemptId:original.attemptId}]);
  await store.transact(s=>submit(s,recovered.id,recovered.token,'known control artifact',23));
  const review=await store.transact(s=>reserveReview(s,'dev','independent-verifier',24,100));
  await store.transact(s=>finishReview(s,recovered.id,review.reviewToken,25,true,'known control evidence',2));
  store.close();store=new SQLiteStore(db);
  state=await store.transact(s=>structuredClone(s));
  const accepted=state.tasks.find(t=>t.id===original.id),exhausted=state.tasks.find(t=>t.id===blocked.id);
  assert.equal(accepted.state,'accepted');assert.equal(Object.hasOwn(accepted,'failure'),false);
  assert.deepEqual(accepted.failureHistory,recovered.failureHistory);
  assert.equal(exhausted.state,'blocked');assert.equal(exhausted.failure,'lease-expired');
  assert.ok(state.attempts.some(a=>a.attemptId===original.attemptId&&a.state==='expired'&&a.reason==='lease-expired'));
  assert.ok(state.attempts.some(a=>a.attemptId===recovered.attemptId&&a.phase==='review'&&a.state==='passed'));
 }finally{store.close();await rm(root,{recursive:true,force:true});}
});
