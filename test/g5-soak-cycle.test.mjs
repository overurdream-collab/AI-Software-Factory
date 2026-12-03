import test from 'node:test';
import assert from 'node:assert/strict';
import {publicReadOnlyFetch,REPOSITORY} from '../scripts/g5-soak-cycle.mjs';

test('public trial transport strips credentials and fixes GET-only metadata scope',async()=>{
 const seen=[];const adapter=publicReadOnlyFetch({fetchImpl:async(url,options)=>{seen.push({url,options});return {ok:true};}});
 await adapter('https://api.github.com/repos/'+REPOSITORY+'/pulls?state=all',{method:'GET',headers:{Authorization:'Bearer secret',Cookie:'secret'},redirect:'follow'});
 assert.equal(seen.length,1);assert.equal(seen[0].options.redirect,'error');assert.equal(seen[0].options.headers.Authorization,undefined);assert.equal(seen[0].options.headers.Cookie,undefined);
 for(const [url,options] of [
  ['https://api.github.com/repos/'+REPOSITORY+'/pulls',{method:'POST',body:'{}'}],
  ['https://api.github.com/repos/'+REPOSITORY+'/pulls',{method:'GET',body:'{}'}],
  ['https://api.github.com/repos/other/repo/pulls',{}],
  ['https://example.invalid/repos/'+REPOSITORY+'/pulls',{}],
  ['https://api.github.com/repos/'+REPOSITORY+'/actions/runs',{}],
  ['https://user:secret@api.github.com/repos/'+REPOSITORY+'/pulls',{}],
  ['https://api.github.com/repos/'+REPOSITORY+'/pulls#fragment',{}]
 ])await assert.rejects(adapter(url,options));
 assert.equal(seen.length,1,'rejected requests must never reach the network');
});

test('public trial metadata budget fails closed before an excess request',async()=>{
 let calls=0;const adapter=publicReadOnlyFetch({maxRequests:1,fetchImpl:async()=>{calls++;return {ok:true};}});
 const url='https://api.github.com/repos/'+REPOSITORY+'/pulls';await adapter(url);
 await assert.rejects(adapter(url),/budget/);assert.equal(calls,1);
});
