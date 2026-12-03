import {createHash} from 'node:crypto';
import {ownTask} from './contracts.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&Buffer.byteLength(x)<=max&&!x.includes('\0');
const fields=['version','parentOrderId','profile','task','brief','objective','acceptance'];
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// The manager's words are task data. This envelope grants no paths, commands,
// credentials, or capabilities; those remain in the operator-owned catalog.
export function createWorkIntent({parentOrderId,profile,task,brief,objective,acceptance}={}){
 const value={version:1,parentOrderId,profile,task,brief,objective,acceptance};
 if(!uuid.test(parentOrderId??'')||!['react-proof','flutter-proof','build-proof','multi-proof','build-delivery'].includes(profile)||
    !ownTask(task)||!text(brief,12000)||!text(objective,1600)||!text(acceptance,1600))throw Error('invalid-work-intent');
 return {...value,digest:digest(value)};
}
export function validateWorkIntent(value,task=null){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==fields.length+1||
    !fields.every(k=>Object.hasOwn(value,k))||!Object.hasOwn(value,'digest')||value.version!==1||task!==null&&value.task!==task)return null;
 try{const clean=createWorkIntent(value);return clean.digest===value.digest?clean:null;}catch{return null;}
}
