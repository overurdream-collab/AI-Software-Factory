import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {frontendProfile} from './profiles.mjs';
import {createFrontendAgent,verifyFrontendSource} from './agent.mjs';
const [framework,image,mode]=process.argv.slice(2);
const profile=frontendProfile(framework);
assert.ok(profile);
if(mode==='controls'){
 const source=await readFile(new URL('./controls/'+profile.filename,import.meta.url),'utf8');
 const positive=await verifyFrontendSource({framework,image,source});
 console.log(JSON.stringify({control:'positive-handwritten',...positive}));
 assert.equal(positive.status,'pass');
 const negative=await verifyFrontendSource({framework,image,source:source.replace(
  framework==='react'?'aria-live="polite"':'liveRegion: true',framework==='react'?'aria-live="off"':'liveRegion: false')});
 console.log(JSON.stringify({control:'negative-handwritten',...negative}));
 assert.equal(negative.status,'fail');
}else{
 assert.equal(mode,'live');
 const r=await createFrontendAgent({images:{[framework]:image}})(framework);
 const {patch,...evidence}=r;
 console.log(JSON.stringify(evidence)); // No candidate text in logs.
 if(patch&&r.status==='pass'&&process.env.FRONTEND_OUTPUT){
  await writeFile(join(process.env.FRONTEND_OUTPUT,profile.filename),patch,{mode:0o600});
  await writeFile(join(process.env.FRONTEND_OUTPUT,'evidence.json'),JSON.stringify(evidence,null,2)+'\n',{mode:0o600});
 }
 assert.equal(r.status,'pass');
}
