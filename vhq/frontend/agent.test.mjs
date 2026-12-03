import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {frontendProfile} from './profiles.mjs';
import {createFrontendAgent,attestFrontend,scopedSource,localFrontendModel,modelPin} from './agent.mjs';
const image='sha256:'+'a'.repeat(64);
const hash=source=>createHash('sha256').update(source).digest('hex');
for(const framework of ['react','flutter']){
 const p=frontendProfile(framework);
 const source=await readFile(new URL('./controls/'+p.filename,import.meta.url),'utf8');
 test(framework+' requires independent exact source, framework, and complete test evidence',async()=>{
  assert.ok(scopedSource(framework,source));
  const evidence={status:'pass',plan:p.testPlan,profile:framework,sourceDigest:hash(source),runtime:'docker-offline',tests:4,imageId:image};
  assert.ok(attestFrontend(p,source,evidence,image));
  assert.equal(attestFrontend(p,source+'\n',evidence,image),false);
  assert.equal(attestFrontend(p,source,{...evidence,tests:3},image),false);
  const run=createFrontendAgent({images:{[framework]:image},preflight:async()=>({status:'pass'}),
   generate:async({goal})=>{assert.equal(goal,p.goal);return source;},verify:async input=>{assert.equal(input.profile,p);return evidence;}});
  const observed=await run(framework);
  assert.equal(observed.status,'pass');assert.equal(observed.patch,source);assert.equal(observed.profile,framework);
 });
}
test('missing verifier prevents any generation, and nonapproved profiles are blocked',async()=>{
 let calls=0;const run=createFrontendAgent({preflight:async()=>({status:'blocked'}),generate:async()=>{calls++;}});
 assert.equal((await run('react')).status,'blocked');
 assert.equal((await run('unknown')).status,'blocked');assert.equal(calls,0);
});
test('scope guard rejects external imports and direct process or DOM effects',()=>{
 assert.equal(scopedSource('react','import A from "other"; export function StatusBadge(){}'),false);
 assert.equal(scopedSource('react','export function StatusBadge(){return document.title;}'),false);
 assert.equal(scopedSource('flutter',"import 'dart:io'; import 'package:flutter/material.dart'; class StatusBadge {} enum BadgeStatus{ready}"),false);
});
test('model provider never calls generation unless the verified local pin is present',async()=>{
 const urls=[];const run=localFrontendModel(async(url,opts)=>{
  urls.push(url);assert.equal(opts.redirect,'error');return new Response(JSON.stringify({models:[{name:modelPin.name,digest:'wrong'}]}));
 });
 await assert.rejects(()=>run({goal:'trusted fixture'}),/model-not-verified/);
 assert.deepEqual(urls,['http://127.0.0.1:11434/api/tags']);
});
test('missing or stale acceptance records are never published as passing',async()=>{
 let calls=0;
 const p=frontendProfile('react'),source=await readFile(new URL('./controls/'+p.filename,import.meta.url),'utf8');
 const run=createFrontendAgent({images:{react:image},preflight:async()=>({status:'pass'}),generate:async()=>{calls++;return source;},verify:async()=>({status:'pass',tests:4})});
 const observed=await run('react');assert.equal(observed.status,'fail');assert.equal(calls,2);assert.equal(observed.patch,undefined);
});
