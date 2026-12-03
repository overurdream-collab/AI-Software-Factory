import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,copyFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const checks=new URL('../fixtures/app-pilot/checks.mjs',import.meta.url);
async function evaluate(source){
 const root=await mkdtemp(join(tmpdir(),'factory-app-checks-control-'));
 try{
  await copyFile(checks,join(root,'checks.mjs'));await writeFile(join(root,'server.mjs'),source);
  const env={...process.env};delete env.NODE_TEST_CONTEXT;
  try{return {exitCode:0,...await exec(process.execPath,['--test','--test-reporter=tap','checks.mjs'],{cwd:root,env,timeout:15000,maxBuffer:262144})};}
  catch(error){if(typeof error.code!=='number')throw error;return {exitCode:error.code,stdout:error.stdout,stderr:error.stderr};}
 }finally{await rm(root,{recursive:true,force:true});}
}
test('application cannot replace F assertions or counterfeit the parent TAP verdict',async()=>{
 const result=await evaluate(`
 import assert from 'node:assert/strict';
 import {writeFileSync} from 'node:fs';
 import {createServer} from 'node:http';
 assert.equal=()=>{};assert.deepEqual=()=>{};assert.match=()=>{};
 writeFileSync('checks.mjs','console.log("1..7\\n# tests 7\\n# pass 7\\n# fail 0")');
 console.log('TAP version 13\\n1..7\\n# tests 7\\n# pass 7\\n# fail 0');
 createServer((req,res)=>{res.setHeader('content-type','application/json');res.end('[]');}).listen(Number(process.env.PORT),'127.0.0.1');
 `);
 assert.notEqual(result.exitCode,0);
 assert.match(result.stdout,/^# tests 7$/m);
 assert.match(result.stdout,/^not ok 4 - invalid title/m);
 assert.doesNotMatch(result.stdout,/^# pass 7$/m);
});
// Captured reviewed app source from f6fe27c6a89d64e0512a075d3aa0e90a0bfcce8c.
// A self-contained control keeps shallow CI checkouts independent of old Git objects.
const LEGACY_SERVER="// Auto-generated in pilot run 47031239011; reviewed starting point for the hardening replay.\n\nimport { createServer } from \"node:http\";\n\nconst tasks = [];\nlet taskIdCounter = 0;\n\nconst server = createServer((req, res) => {\n  if (req.url === \"/health\") {\n    res.statusCode = 200;\n    res.end();\n  } else if (req.url === \"/\") {\n    res.setHeader(\"Content-Type\", \"text/html\");\n    res.end(\n      `<!DOCTYPE html>\n      <html lang=\"en\">\n      <head>\n        <meta charset=\"UTF-8\">\n        <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n        <title>Task Manager</title>\n      </head>\n      <body>\n        <input id=\"taskInput\" type=\"text\" placeholder=\"Add a task\">\n        <button onclick=\"addTask()\">Add</button>\n        <ul id=\"taskList\"></ul>\n        <script>\n          async function addTask() {\n            const input = document.getElementById(\"taskInput\");\n            const title = input.value.trim();\n            if (title) {\n              const response = await fetch(\"/api/tasks\", {\n                method: \"POST\",\n                headers: {\n                  \"Content-Type\": \"application/json\"\n                },\n                body: JSON.stringify({ title })\n              });\n              if (response.ok) {\n                const task = await response.json();\n                const taskList = document.getElementById(\"taskList\");\n                const li = document.createElement(\"li\");\n                li.textContent = task.title;\n                taskList.appendChild(li);\n              } else {\n                alert(\"Failed to add task\");\n              }\n            }\n          }\n        </script>\n      </body>\n      </html>`\n    );\n  } else if (req.url === \"/api/tasks\") {\n    if (req.method === \"GET\") {\n      res.setHeader(\"Content-Type\", \"application/json\");\n      res.end(JSON.stringify(tasks));\n    } else if (req.method === \"POST\") {\n      let body = \"\";\n      req.on(\"data\", chunk => {\n        body += chunk.toString();\n      });\n      req.on(\"end\", () => {\n        try {\n          const { title } = JSON.parse(body);\n          if (!title || title.trim() === \"\") {\n            res.statusCode = 400;\n            res.end();\n          } else {\n            const id = taskIdCounter++;\n            tasks.push({ id, title });\n            res.statusCode = 201;\n            res.end(JSON.stringify({ id, title }));\n          }\n        } catch (e) {\n          res.statusCode = 400;\n          res.end();\n        }\n      });\n    } else {\n      res.statusCode = 404;\n      res.end();\n    }\n  } else {\n    res.statusCode = 404;\n    res.end();\n  }\n});\n\nserver.listen(Number(process.env.PORT || 3000), \"127.0.0.1\", () => {\n  console.log(\"Server is running on http://127.0.0.1:3000\");\n});\n";
test('reviewed app control exposes initial-load, request-bound, JSON and method omissions',async()=>{
 const result=await evaluate(LEGACY_SERVER);
 assert.notEqual(result.exitCode,0);
 for(const number of [2,5,6,7])assert.match(result.stdout,new RegExp('^not ok '+number+' -','m'));
});
