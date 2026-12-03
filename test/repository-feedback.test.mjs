import assert from 'node:assert/strict';
import test from 'node:test';
import {selectAssertionHints} from '../src/repository-worker.mjs';

test('precise retry feedback only selects operator-pinned acceptance hints',()=>{
 const input=[
  'not ok 6 - untrusted raw diagnostic',
  '    error: private candidate text',
  '      at TestContext.<anonymous> (file:///sandbox/fixtures/app-pilot/checks.mjs:72:57)',
  'not ok 7 - another raw diagnostic',
  '      at TestContext.<anonymous> (file:///sandbox/mismatched/checks.mjs:83:13)',
  'not ok 8 - check outside scope',
  '      at TestContext.<anonymous> (file:///sandbox/fixtures/app-pilot/checks.mjs:72:57)'
 ].join('\n');
 const lookup={6:{72:'successful replies must use JSON'},7:{83:'Allow must list GET'},8:{72:'outside scope'}};
 assert.deepEqual(selectAssertionHints(input,[6,7],lookup),['successful replies must use JSON']);
 assert.deepEqual(selectAssertionHints(input,[7],lookup),[]);
});
