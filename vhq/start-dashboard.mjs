import {runHttpPilot,listHttpModels} from './opencode-http.mjs';
import {openRegistry} from './registry.mjs';
import {createDashboard} from './dashboard-server.mjs';
import {randomBytes} from 'node:crypto';
import {openPostgresRuntime} from './postgres-runtime.mjs';
import {openTestIntake} from './test-intake-runtime.mjs';
import {openAssurance} from './assurance/service.mjs';
import {createFrontendAgent} from './frontend/agent.mjs';
import {createCodingDispatch} from './assurance/coding-dispatch.mjs';
import {createDeliveryCallback} from './delivery/bridge.mjs';
import {openWorkOrders} from './operations/orders.mjs';
import {createReadiness,createManagerPreflight} from './operations/readiness.mjs';
import {openManager} from './manager/manager.mjs';
import {fileURLToPath} from 'node:url';
const dashboardPort=Number(process.env.VHQ_PORT||8787);
if(!Number.isInteger(dashboardPort)||dashboardPort<1024||dashboardPort>65535)throw Error('invalid VHQ_PORT');
const expiresAt=Date.now()+3600000;
const testMode=process.env.VHQ_TEST_INTAKE_MODE==='1';
const backend=process.env.VHQ_RUNTIME_BACKEND||'sqlite';
if(!['sqlite','postgres'].includes(backend))throw Error('unsupported runtime backend');
if(testMode&&backend!=='sqlite')throw Error('test intake mode must not select production runtime');
const testIntake=testMode?await openTestIntake({expiresAt}):null;
const postgres=backend==='postgres'?await openPostgresRuntime():null;
const token=randomBytes(32).toString('hex');
const registry=openRegistry(process.env.VHQ_DB||'vhq-local.sqlite');
const repositoryPath=fileURLToPath(new URL('..',import.meta.url));
const dispatch=process.env.VHQ_CODING_PILOT==='1'?createCodingDispatch({repositoryPath,imageDigest:process.env.VHQ_CODING_IMAGE_DIGEST,
 sourceRevision:process.env.FACTORY_SOURCE_REVISION,baseBranch:process.env.FACTORY_BASE_BRANCH,evidenceRoot:process.env.FACTORY_EVIDENCE_ROOT}):null;
const frontendImages={react:process.env.VHQ_FRONTEND_REACT_IMAGE,flutter:process.env.VHQ_FRONTEND_FLUTTER_IMAGE};
const frontendProfiles=Object.keys(frontendImages).filter(k=>/^sha256:[a-f0-9]{64}$/.test(frontendImages[k]||''));
const frontend=createFrontendAgent({images:frontendImages});
const assurance=openAssurance({repositoryPath,frontend,frontendProfiles,databasePath:process.env.VHQ_ASSURANCE_DB||'vhq-assurance.sqlite',dispatch});
const workOrders=openWorkOrders({databasePath:process.env.VHQ_ORDERS_DB||'vhq-orders.sqlite',assurance});
const readiness=createReadiness({assurance,orders:workOrders,frontendImages,buildImage:process.env.VHQ_CODING_IMAGE_DIGEST});
const managerPreflight=createManagerPreflight({assurance,frontendImages,buildImage:process.env.VHQ_CODING_IMAGE_DIGEST});
const delivery=createDeliveryCallback({repositoryPath,token:process.env.FACTORY_GITHUB_DELIVERY_TOKEN,runId:process.env.GITHUB_RUN_ID});
const manager=openManager({orders:workOrders,assurance,preflight:managerPreflight,delivery,databasePath:process.env.VHQ_MANAGER_DB||'vhq-manager.sqlite',enabled:process.env.VHQ_MANAGER_LOCAL==='1'});
const observations={'deepseek-v4.1-flash-free':'quota-reported'};
let probing=false;
async function probeModel(modelID){
 if(probing)throw Error('probe-busy');
 probing=true;
 try{const result=await runHttpPilot({modelID,probe:true,onStage:stage=>console.log('VHQ probe:',stage)});observations[modelID]='verified-response';return {modelID,state:'verified-response',checkedAt:result.checkedAt};}
 catch(e){const state=['http-status-429','http-quota-or-rate-limit','http-status-402'].includes(e.message)?'quota-reported':e.name==='TimeoutError'?'timeout-unknown':'attempt-blocked';observations[modelID]=state;return {modelID,state};}
 finally{probing=false;}
}
const server=createDashboard({registry,assurance,workOrders,readiness,manager,...(testIntake?{runtimeReader:testIntake.read,testIntake:testIntake.submit}:postgres?{runtimeReader:postgres.read}:{}),repository:'overurdream-collab/AI-Software-Factory',token,probeModel,modelLister:kind=>listHttpModels({kind,observations}),pilotRunner:async modelID=>{try{const result=await runHttpPilot({modelID,onStage:stage=>console.log('VHQ HTTP:',stage)});observations[modelID]='verified-response';return result;}catch(e){observations[modelID]=e.message==='http-status-429'?'quota-reported':'attempt-blocked';throw e;}},pilotEnabled:process.env.VHQ_ENABLE_FREE_PILOT==='1'&&!!process.env.VHQ_OPENCODE_PASSWORD,expiresAt});
server.listen(dashboardPort,'127.0.0.1',()=>{console.log('Runtime backend: '+(testMode?'postgres isolated test':backend));console.log('Open http://127.0.0.1:'+dashboardPort+'/#assurance');console.log('Local operator token (expires in 1 hour; do not share): '+token);});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(async()=>{try{await testIntake?.close();await postgres?.close();}finally{manager.close();workOrders.close();assurance.close();registry.close();}}));
