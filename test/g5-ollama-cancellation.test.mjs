import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitizeSlots, assertReleaseTransition, PIN} from '../scripts/g5-ollama-cancellation.mjs';

test('server metrics retain task identity without prompt or generated text', () => {
  const value = sanitizeSlots([{id: 0, id_task: 17, is_processing: true, n_ctx: 2048,
    prompt: 'private prompt', generated: 'private response',
    params: {n_predict: 256, secret: 'private setting'},
    next_token: [{n_decoded: 2, n_remain: 254, has_next_token: true, token: 'private token'}]}]);
  assert.equal(value[0].id_task, 17);
  assert.equal(value[0].next_token.n_decoded, 2);
  assert.equal(value[0].n_predict, 256);
  assert.equal(JSON.stringify(value).includes('private'), false);
});

test('server busy-to-idle transition requires the same slot and exact runner task', () => {
  const busy = [{id: 0, id_task: 17, is_processing: true}];
  assert.doesNotThrow(() => assertReleaseTransition(busy, [{id: 0, id_task: 17, is_processing: false}]));
  assert.throws(() => assertReleaseTransition(busy, [{id: 0, id_task: 18, is_processing: false}]));
  assert.throws(() => assertReleaseTransition(busy, [{id: 1, id_task: 17, is_processing: false}]));
  assert.throws(() => assertReleaseTransition(busy, [{id: 0, id_task: 17, is_processing: true}]));
  assert.throws(() => assertReleaseTransition([{id: 0, id_task: 17, is_processing: false}], [{id: 0, id_task: 17, is_processing: false}]));
});

test('a loaded model or a multi-slot service cannot substitute for isolated server task evidence', () => {
  assert.throws(() => sanitizeSlots({models: [{name: PIN.model}]}));
  assert.throws(() => sanitizeSlots([]));
  assert.throws(() => sanitizeSlots([{id: 0, is_processing: false}, {id: 1, is_processing: false}]));
  assert.throws(() => sanitizeSlots([{id: 0, id_task: '17', is_processing: true}]));
  assert.throws(() => sanitizeSlots([{id: 0, is_processing: 'false'}]));
  assert.throws(() => assertReleaseTransition([{id: 0, is_processing: true}], [{id: 0, is_processing: false}]));
});
