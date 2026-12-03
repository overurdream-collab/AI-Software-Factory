// Only an operator-owned profile can grant access. A brief or model cannot create tasks.
const define=(id,title,works,handoff='handoff-local')=>{
 const tasks={};
 for(const work of works)tasks[work.task]=Object.freeze({role:work.role,kind:'coding',profile:work.profile});
 tasks['static-defense']=Object.freeze({role:'S',kind:'security',profile:null,requiredBefore:Object.freeze(works.map(w=>w.task))});
 tasks['verify-outputs']=Object.freeze({role:'F',kind:'proof',profile:null,requiredBefore:Object.freeze(['static-defense',...works.map(w=>w.task)])});
 tasks[handoff]=Object.freeze({role:'C',kind:'handoff',profile:null,requiredBefore:Object.freeze(['verify-outputs'])});
 return Object.freeze({id,title,version:1,tasks:Object.freeze(tasks),required:Object.freeze(Object.keys(tasks))});
};
const react={task:'react-component',role:'G',profile:'react'};
const flutter={task:'flutter-component',role:'G',profile:'flutter'};
const build={task:'build-pilot',role:'B',profile:null};
export const managerProfiles=Object.freeze(Object.fromEntries([
 define('react-proof','التأهيل الكامل من المدير · React',[react]),
 define('flutter-proof','التأهيل الكامل من المدير · Flutter',[flutter]),
 define('build-proof','التأهيل الكامل من المدير · بناء التطبيق التجريبي',[build]),
 define('build-delivery','بناء التطبيق وفحصه وتسليمه إلى GitHub',[build],'handoff-github'),
 define('multi-proof','التأهيل المتعدد · بناء + React + Flutter',[build,react,flutter])
].map(p=>[p.id,p])));
export function selectManagerProfile(id){return typeof id==='string'&&Object.hasOwn(managerProfiles,id)?managerProfiles[id]:null;}
export function listManagerProfiles(){return Object.values(managerProfiles).map(({id,title,required})=>({id,title,required}));}
