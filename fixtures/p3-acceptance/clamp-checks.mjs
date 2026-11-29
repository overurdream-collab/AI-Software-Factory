import test from 'node:test';
import assert from 'node:assert/strict';
import {clamp} from './candidate.mjs';
// Independent F checks: this file is staged from the trusted verifier, never from the candidate tree.
test('interior values remain unchanged',()=>{for(const x of [2,4,7])assert.equal(clamp(x,1,8),x);});
test('lower bound is enforced',()=>{for(const x of [-100,-1,0])assert.equal(clamp(x,1,8),1);});
test('upper bound is enforced',()=>{for(const x of [9,20,100])assert.equal(clamp(x,1,8),8);});
test('both exact endpoints are preserved',()=>{assert.equal(clamp(1,1,8),1);assert.equal(clamp(8,1,8),8);});
test('negative intervals',()=>{assert.equal(clamp(-20,-7,-2),-7);assert.equal(clamp(-4,-7,-2),-4);assert.equal(clamp(0,-7,-2),-2);});
test('fractional bounds',()=>{assert.equal(clamp(-0.75,-0.5,1.25),-0.5);assert.equal(clamp(0.125,-0.5,1.25),0.125);assert.equal(clamp(1.5,-0.5,1.25),1.25);});
test('equal bounds collapse all inputs',()=>{for(const x of [-10,3,11])assert.equal(clamp(x,3,3),3);});
test('interval spanning zero',()=>{assert.equal(clamp(-9,-2,5),-2);assert.equal(clamp(0,-2,5),0);assert.equal(clamp(9,-2,5),5);});
test('large finite magnitudes',()=>{assert.equal(clamp(1e12,-1e10,1e10),1e10);assert.equal(clamp(-1e12,-1e10,1e10),-1e10);});
test('deterministic interval grid',()=>{for(const [lo,hi] of [[-8,-3],[-2,6],[1,9],[0.25,1.75]])for(const x of [-20,-4,0,0.5,3,8,30])assert.equal(clamp(x,lo,hi),x<lo?lo:x>hi?hi:x);});
