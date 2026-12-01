import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluate} from '../p3-acceptance/evaluate.mjs';

// F owns these checks. They are never included in the model prompt.
const check=(calls,expected)=>assert.deepEqual(evaluate('clamp',calls,new URL('./clamp.mjs',import.meta.url)),expected);
test('keeps an interior positive value',()=>check([[4,1,8]],[4]));
test('caps values above the upper bound',()=>check([[19,1,8]],[8]));
test('raises values below the lower bound',()=>check([[-9,1,8]],[1]));
test('preserves both exact boundaries',()=>check([[1,1,8],[8,1,8]],[1,8]));
test('handles an entirely negative interval',()=>check([[-20,-7,-2],[0,-7,-2],[-4,-7,-2]],[-7,-2,-4]));
test('supports fractional values and bounds',()=>check([[-0.75,-0.5,1.25],[0.125,-0.5,1.25],[1.5,-0.5,1.25]],[-0.5,0.125,1.25]));
test('collapses equal bounds for low interior and high inputs',()=>check([-10,3,11].map(value=>[value,3,3]),[3,3,3]));
