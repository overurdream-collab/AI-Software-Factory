import test from 'node:test';
import assert from 'node:assert/strict';
import {reserveDelivery,finishDelivery,getDelivery} from '../src/attempt-store.mjs';
test('successful delivery retry preserves resolved failure only as history',()=>{
 const s={},key='owner/repo:task',sha='a'.repeat(40);
 const first=reserveDelivery(s,key,'worker1',1,10);
 finishDelivery(s,key,first.token,2,{state:'pending',failure:'temporary'});
 const next=reserveDelivery(s,key,'worker2',3,10);
 assert.throws(()=>finishDelivery(s,key,first.token,4,{state:'pending'}),/stale/);
 finishDelivery(s,key,next.token,4,{state:'delivered',commitSha:sha,checkedCommit:sha,prNumber:1,prUrl:'https://github.com/owner/repo/pull/1',checkRunIds:[1]});
 const d=getDelivery(s,key);
 assert.equal(d.state,'delivered');
 assert.equal(Object.hasOwn(d,'failure'),false);
 assert.deepEqual(d.failureHistory,[{failure:'temporary',resolvedAt:4}]);
 assert.equal(reserveDelivery(s,key,'worker3',5,10),null);
});
