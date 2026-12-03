import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluate} from './evaluate.mjs';
const check=(values,expected)=>assert.deepEqual(evaluate('sum',values.map(x=>[x])),expected);
test('empty array returns zero',()=>check([[]],[0]));
test('single element contributes',()=>check([[-12],[0],[13]],[-12,0,13]));
test('all elements contribute',()=>check([[2,3,4]],[9]));
test('first element contributes',()=>check([[17,0,0]],[17]));
test('last element contributes',()=>check([[0,0,23]],[23]));
test('mixed signed values',()=>check([[-9,4,-2,11]],[4]));
test('fractional values',()=>check([[0.25,-0.5,1.125]],[0.875]));
test('zeroes and cancellation',()=>check([[0,0,0],[-6,6,-2,2]],[0,0]));
test('many elements',()=>check([Array.from({length:101},(_,i)=>i-50)],[0]));
// The child freezes input arrays using captured primitives before importing candidate code.
test('input array is not mutated',()=>check([[3,-1,7]],[9]));
