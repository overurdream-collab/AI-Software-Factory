import test from 'node:test';
import assert from 'node:assert/strict';
import {reserveReview,finishReview} from '../src/review-lease.mjs';
import {recordResource} from '../src/attempt-store.mjs';
import {createReconciler} from '../src/reconciler.mjs';

test('expired verifier resource is fenced while replacement and unrelated containers survive', async()=>{
 const state={tasks:[{id:'repair',role:'dev',state:'review',worker:'worker',attemptId:'execution-1',artifact:'retained patch'}]};
 const store={transact:async fn=>fn(state)};
 const old=reserveReview(state,'dev','F-old',100,10);
 const name='factory-project-11111111-1111-4111-8111-111111111111';
 const nextName='factory-project-22222222-2222-4222-8222-222222222222';
 const register=(id,n,t,at)=>recordResource(state,{id,name:n,taskId:t.id,attemptId:t.attemptId,leaseToken:t.reviewToken,owner:t.reviewOwner,kind:'docker',createdAt:at});
 register('old',name,old,101);
 const replacement=reserveReview(state,'dev','F-new',111,100);
 assert.equal(replacement.artifact,old.artifact);
 assert.equal(replacement.attemptId,old.attemptId);
 register('new',nextName,replacement,112);
 assert.throws(()=>finishReview(state,'repair',old.reviewToken,112,true,'stale',3),/stale review/);
 const id='a'.repeat(64), calls=[];
 const docker=async args=>{
  calls.push(args);
  if(args[0]==='container'&&args[2]===name)return {code:0,stdout:JSON.stringify([{Id:id,Name:'/'+name,Config:{Labels:{'factory.runtime':'project-v1','factory.task':'repair','factory.attempt':'execution-1'}}}])};
  if(args[0]==='rm'&&args[2]===id)return {code:0,stderr:''};
  throw Error('unexpected Docker operation');
 };
 const reconcile=createReconciler({store,clock:()=>113,docker});
 assert.deepEqual(await reconcile(),['old']);
 assert.deepEqual(await reconcile(),[]);
 assert.deepEqual(calls,[['container','inspect',name],['rm','-f',id]]);
 assert.equal(state.resources[0].cleanedAt,113);
 assert.equal(state.resources[1].cleanedAt,undefined);
 assert.equal(state.tasks[0].reviewToken,replacement.reviewToken);
 assert.equal(state.attempts[0].state,'expired');
});
