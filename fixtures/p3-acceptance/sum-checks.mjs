import test from 'node:test';
import assert from 'node:assert/strict';
import {sum} from './candidate.mjs';
// Independent F checks: inputs cover omissions, mutation, constants and arithmetic regressions.
test('empty array returns zero',()=>assert.equal(sum([]),0));
test('single element contributes',()=>{for(const x of [-12,0,13])assert.equal(sum([x]),x);});
test('all elements contribute',()=>assert.equal(sum([2,3,4]),9));
test('first element contributes',()=>assert.equal(sum([17,0,0]),17));
test('last element contributes',()=>assert.equal(sum([0,0,23]),23));
test('mixed signed values',()=>assert.equal(sum([-9,4,-2,11]),4));
test('fractional values',()=>assert.equal(sum([0.25,-0.5,1.125]),0.875));
test('zeroes and cancellation',()=>{assert.equal(sum([0,0,0]),0);assert.equal(sum([-6,6,-2,2]),0);});
test('many elements',()=>assert.equal(sum(Array.from({length:101},(_,i)=>i-50)),0));
test('input array is not mutated',()=>{const values=Object.freeze([3,-1,7]);assert.equal(sum(values),9);assert.deepEqual(values,[3,-1,7]);});
