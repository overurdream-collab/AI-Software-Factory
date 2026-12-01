import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluate} from './evaluate.mjs';
// Only F's trusted process owns assertions; candidate code runs in a child process.
const check=(inputs,expected)=>assert.deepEqual(evaluate('clamp',inputs),expected);
test('interior values remain unchanged',()=>check([2,4,7].map(x=>[x,1,8]),[2,4,7]));
test('lower bound is enforced',()=>check([-100,-1,0].map(x=>[x,1,8]),[1,1,1]));
test('upper bound is enforced',()=>check([9,20,100].map(x=>[x,1,8]),[8,8,8]));
test('both exact endpoints are preserved',()=>check([[1,1,8],[8,1,8]],[1,8]));
test('negative intervals',()=>check([[-20,-7,-2],[-4,-7,-2],[0,-7,-2]],[-7,-4,-2]));
test('fractional bounds',()=>check([[-0.75,-0.5,1.25],[0.125,-0.5,1.25],[1.5,-0.5,1.25]],[-0.5,0.125,1.25]));
test('equal bounds collapse all inputs',()=>check([-10,3,11].map(x=>[x,3,3]),[3,3,3]));
test('interval spanning zero',()=>check([[-9,-2,5],[0,-2,5],[9,-2,5]],[-2,0,5]));
test('large finite magnitudes',()=>check([[1e12,-1e10,1e10],[-1e12,-1e10,1e10]],[1e10,-1e10]));
test('deterministic interval grid',()=>{const inputs=[],expected=[];for(const [lo,hi] of [[-8,-3],[-2,6],[1,9],[0.25,1.75]])for(const x of [-20,-4,0,0.5,3,8,30]){inputs.push([x,lo,hi]);expected.push(x<lo?lo:x>hi?hi:x);}check(inputs,expected);});
