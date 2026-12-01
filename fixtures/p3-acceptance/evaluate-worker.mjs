import {readFileSync,writeSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {basename} from 'node:path';
// Capture protocol and input-hardening primitives before candidate import. The
// request identifiers stay in this trusted module's closure, never in function arguments.
const parse=JSON.parse,read=readFileSync,write=writeSync,freeze=Object.freeze,finite=Number.isFinite,apply=Reflect.apply;
const exit=process.exit.bind(process),isArray=Array.isArray,string=String;
const request=parse(read(0,'utf8'));
function harden(value,depth=0){
 if(depth>4)throw Error('invalid input depth');
 if(typeof value==='number'){if(!finite(value))throw Error('nonfinite input');return value;}
 if(!isArray(value)||value.length>1024)throw Error('invalid input');
 for(let i=0;i<value.length;i++)harden(value[i],depth+1);
 return freeze(value);
}
try{
 if(request.version!==1||!['clamp','sum'].includes(request.fn)||!isArray(request.calls)||request.calls.length<1||request.calls.length>128||!/^[-a-f0-9]{36}$/.test(request.session)||!/^[-a-f0-9]{36}$/.test(request.requestId))throw Error('invalid trusted request');
 harden(request.calls);const session=request.session,requestId=request.requestId,fn=request.fn,calls=request.calls;
 const candidateFile=new URL(request.candidateFile);
 if(candidateFile.protocol!=='file:'||!['candidate.mjs','clamp.mjs'].includes(basename(fileURLToPath(candidateFile))))throw Error('unsupported trusted candidate module');
 if(typeof request.candidateSource!=='string'||Buffer.byteLength(request.candidateSource)>16384)throw Error('invalid captured source');
 // The single-file pilot imports captured bytes, never a file the previous
 // candidate process may have replaced. Relative project imports fail closed.
 const candidateURL='data:text/javascript;base64,'+Buffer.from(request.candidateSource,'utf8').toString('base64');
 const candidate=await import(candidateURL);
 if(typeof candidate[fn]!=='function')throw Error('missing function');
 let values='';
 for(let i=0;i<calls.length;i++){
  const value=apply(candidate[fn],undefined,calls[i]);
  if(typeof value!=='number'||!finite(value))throw Error('invalid function return');
  if(i)values+=',';values+=string(value);
 }
 // A manually assembled numeric frame avoids candidate changes to JSON methods,
 // Object.prototype.toJSON, console or process.send. No test verdict is accepted.
 write(3,'{"version":1,"session":"'+session+'","requestId":"'+requestId+'","values":['+values+']}\n');
 exit(0);
}catch{exit(70);}
