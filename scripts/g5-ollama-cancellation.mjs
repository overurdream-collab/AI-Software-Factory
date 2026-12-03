import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createWriteStream} from 'node:fs';
import {mkdir, readFile, readdir, realpath, access, writeFile} from 'node:fs/promises';
import {join, resolve, basename} from 'node:path';
import {createServer} from 'node:net';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

export const PIN = Object.freeze({version: '0.40.18', model: 'qwen2.5-coder:1.5b',
  modelDigest: 'd7372fd828518a4d38b1eb196c673c31a85f2ed302b3d1e406c4c2d1b64a0668',
  ollamaSource: '924cc286cc592f49c481fa84e15fa60dbc75989e', llamaCppTag: 'b12651'});
const hash = value => createHash('sha256').update(value).digest('hex');
const options = Object.freeze({num_predict: 256, num_ctx: 2048, temperature: 0, seed: 42});
// Raw continuation has no chat instruction that could cause an early polite end.
const longPrompt = Array.from({length: 40}, (_, i) => String(i + 1)).join(', ') + ',';

export function sanitizeSlots(value) {
  assert.ok(Array.isArray(value) && value.length === 1, 'dedicated runner must have exactly one slot');
  return value.map(slot => {
    assert.ok(Number.isSafeInteger(slot.id) && slot.id >= 0 && typeof slot.is_processing === 'boolean', 'invalid runner slot');
    if (slot.id_task !== undefined) assert.ok(Number.isSafeInteger(slot.id_task) && slot.id_task >= 0, 'invalid runner task identity');
    const token = Array.isArray(slot.next_token) ? slot.next_token[0] : slot.next_token;
    return {id: slot.id, ...(slot.id_task === undefined ? {} : {id_task: slot.id_task}),
      is_processing: slot.is_processing, n_ctx: slot.n_ctx,
      ...(token ? {next_token: {n_decoded: token.n_decoded, n_remain: token.n_remain, has_next_token: token.has_next_token}} : {}),
      ...(slot.params ? {n_predict: slot.params.n_predict} : {})};
  });
}

export function assertReleaseTransition(busy, idle) {
  assert.equal(busy.length, 1); assert.equal(idle.length, 1);
  assert.equal(busy[0].is_processing, true, 'generation must be server-observed busy before abort');
  assert.equal(idle[0].is_processing, false, 'generation must become server-observed idle');
  assert.equal(idle[0].id, busy[0].id, 'runner slot changed');
  assert.equal(idle[0].id_task, busy[0].id_task, 'unrelated task cannot stand in for aborted generation');
  assert.ok(Number.isSafeInteger(busy[0].id_task), 'busy task identity required');
}

async function procIdentity(pid) {
  const stat = await readFile('/proc/' + pid + '/stat', 'utf8');
  const startTime = stat.slice(stat.lastIndexOf(') ') + 2).split(' ')[19];
  const argv = (await readFile('/proc/' + pid + '/cmdline', 'utf8')).split('\0').filter(Boolean);
  return {pid, startTime, argv};
}
async function sameProcess(identity) {
  try { const actual = await procIdentity(identity.pid); return actual.startTime === identity.startTime && JSON.stringify(actual.argv) === JSON.stringify(identity.argv); }
  catch { return false; }
}
async function descendants(pid) {
  // Some managed Linux kernels omit /proc/PID/task/PID/children. Build the
  // parent graph from public process stat fields, then inspect command lines
  // only for descendants of this harness's owned service.
  const pids = (await readdir('/proc')).filter(name => /^[1-9][0-9]*$/.test(name)).map(Number);
  const rows = await Promise.all(pids.map(async candidate => {
    try {
      const stat = await readFile('/proc/' + candidate + '/stat', 'utf8');
      return {pid: candidate, parent: Number(stat.slice(stat.lastIndexOf(') ') + 2).split(' ')[1])};
    } catch {return null;}
  }));
  const found = new Set([pid]), result = [];
  for (let depth = 0; depth < 8; depth++) {
    const children = rows.filter(row => row && !found.has(row.pid) && found.has(row.parent));
    if (!children.length) return result;
    for (const child of children) {found.add(child.pid); result.push(await procIdentity(child.pid));}
  }
  throw Error('unexpected dedicated process tree depth');
}
async function ownedRunner(pid) {
  const runners = (await descendants(pid)).filter(child => basename(child.argv[0]) === 'llama-server');
  assert.equal(runners.length, 1, 'one llama-server descendant of the owned service is required');
  const runner = runners[0], at = name => runner.argv[runner.argv.indexOf(name) + 1];
  assert.equal(at('--host'), '127.0.0.1', 'runner monitoring must be loopback-only');
  assert.ok(runner.argv.includes('--port'));
  const port = Number(at('--port')); assert.ok(Number.isSafeInteger(port) && port > 0 && port < 65536);
  return {...runner, port};
}
async function availablePort() {
  const server = createServer();
  await new Promise((accept, reject) => {server.once('error', reject); server.listen(0, '127.0.0.1', accept);});
  const {port} = server.address(); await new Promise((accept, reject) => server.close(error => error ? reject(error) : accept()));
  return port;
}
async function localJson(port, path, {body, timeoutMs = 5000, signal} = {}) {
  const response = await fetch('http://127.0.0.1:' + port + path, {redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    ...(body ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)} : {})});
  assert.ok(response.ok, 'dedicated local endpoint returned HTTP ' + response.status);
  return response.json();
}

export async function measureCancellation({binary, models, output, settleMs = 5000, generationMs = 180000}) {
  assert.ok(Number.isSafeInteger(settleMs) && settleMs >= 100 && settleMs <= 15000, 'invalid server-stop budget');
  assert.ok(Number.isSafeInteger(generationMs) && generationMs >= 5000 && generationMs <= 300000, 'invalid generation budget');
  binary = await realpath(binary); models = await realpath(models); output = resolve(output);
  await access(binary); await mkdir(output, {recursive: true, mode: 0o700});
  const home = join(output, 'runtime-home'); await mkdir(home, {recursive: true, mode: 0o700});
  const port = await availablePort(), logsPath = join(output, 'owned-ollama.log');
  const log = createWriteStream(logsPath, {flags: 'wx', mode: 0o600});
  await new Promise((accept, reject) => {log.once('open', accept); log.once('error', reject);});
  const env = {...process.env, HOME: home, OLLAMA_MODELS: models, OLLAMA_HOST: '127.0.0.1:' + port,
    OLLAMA_NO_CLOUD: '1', OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '1',
    OLLAMA_KEEP_ALIVE: '5m', OLLAMA_DEBUG: 'false', LLAMA_SERVER_SLOTS_DEBUG: '0'};
  const service = spawn(binary, ['serve'], {env, stdio: ['ignore', 'pipe', 'pipe']});
  service.stdout.pipe(log, {end: false}); service.stderr.pipe(log, {end: false});
  const ended = new Promise(accept => {
    service.once('error', () => accept({error: 'service-spawn-error'}));
    service.once('exit', (code, signal) => accept({code, signal}));
  });
  const samples = [], result = {version: 1, kind: 'g5-server-observed-ollama-cancellation',
    passed: false, pin: PIN, servicePid: service.pid, dedicatedService: true,
    generationTokenLimit: options.num_predict, settleBudgetMs: settleMs,
    observations: samples, startedAt: new Date().toISOString(),
    scope: 'One dedicated single-slot Ollama service; server slot release after client abort and subsequent real generation. Does not establish 24-hour reliability or GPU kernel cancellation timing.'};
  let runner, controller, reader;
  const observe = async phase => {
    assert.ok(await sameProcess(runner), 'owned runner exited or changed identity');
    const requestedAtMonotonicMs = performance.now();
    const slots = sanitizeSlots(await localJson(runner.port, '/slots'));
    // Timestamp the completed observation, not the start of the HTTP request:
    // the reported delay is an upper bound on when idle was observed.
    const sample = {phase, requestedAtMonotonicMs, atMonotonicMs: performance.now(), observedAt: new Date().toISOString(), slots};
    samples.push(sample); return sample;
  };
  const awaitIdle = async (phase, budgetMs) => {
    const end = performance.now() + budgetMs;
    while (performance.now() < end) {
      const sample = await observe(phase);
      if (sample.slots.every(slot => !slot.is_processing)) return sample;
      await delay(25);
    }
    throw Error('server generation did not become idle within bounded observation');
  };
  try {
    const startupEnd = performance.now() + 30000;
    let version;
    while (performance.now() < startupEnd) {
      if (service.exitCode !== null || service.signalCode !== null) throw Error('owned service exited during startup');
      try {version = await localJson(port, '/api/version', {timeoutMs: 1000}); break;} catch {await delay(100);}
    }
    assert.equal(version?.version, PIN.version, 'runtime version must match the pin');
    const tags = await localJson(port, '/api/tags');
    assert.ok(tags.models.some(model => model.name === PIN.model && model.digest === PIN.modelDigest), 'installed model digest must match pin');
    result.runtimeVersion = version.version;
    // Positive control must naturally run all 256 tokens. Early natural EOS is
    // not allowed to masquerade as a cancellation success in the next request.
    const control = await localJson(port, '/api/generate', {timeoutMs: generationMs, body: {
      model: PIN.model, prompt: longPrompt, raw: true, stream: false, options, keep_alive: '5m'
    }});
    assert.equal(control.done, true); assert.equal(control.done_reason, 'length');
    assert.equal(control.eval_count, options.num_predict, 'uncancelled control must reach the full token budget');
    result.uncancelledControl = {done: control.done, doneReason: control.done_reason, evalCount: control.eval_count,
      responseSha256: hash(control.response), evalDurationNs: control.eval_duration};
    runner = await ownedRunner(service.pid);
    result.runner = {pid: runner.pid, startTime: runner.startTime, port: runner.port, executable: basename(runner.argv[0])};
    const initialIdle = await awaitIdle('before-generation', 2000);
    controller = new AbortController();
    const response = await fetch('http://127.0.0.1:' + port + '/api/generate', {method: 'POST', redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(generationMs)]),
      headers: {'content-type': 'application/json'}, body: JSON.stringify({
        model: PIN.model, prompt: longPrompt, raw: true, stream: true, options, keep_alive: '5m'
      })});
    assert.ok(response.ok && response.body, 'streaming generation must start');
    reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', {fatal: true}); let buffer = '', bytes = 0, firstToken;
    while (!firstToken) {
      const chunk = await reader.read(); assert.equal(chunk.done, false, 'generation ended before an actual token');
      bytes += chunk.value.byteLength; assert.ok(bytes <= 262144, 'first token response limit');
      buffer += decoder.decode(chunk.value, {stream: true});
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1); if (!line.trim()) continue;
        const event = JSON.parse(line); assert.equal(event.done, false, 'natural completion cannot substitute for cancellation');
        if (typeof event.response === 'string' && event.response.length) {firstToken = {atMonotonicMs: performance.now(), responseSha256: hash(event.response), done: event.done}; break;}
      }
    }
    result.firstActualToken = firstToken;
    const busy = await observe('generation-busy-before-abort');
    assert.equal(busy.slots[0].is_processing, true, 'server must still be processing at the abort boundary');
    assert.ok(Number.isSafeInteger(busy.slots[0].id_task));
    assert.notEqual(busy.slots[0].id_task, initialIdle.slots[0].id_task, 'a fresh actual runner task is required');
    const abortAt = performance.now(); controller.abort();
    result.abortAtMonotonicMs = abortAt;
    const clientAbort = (async () => {
      try {
        let extraBytes = 0;
        while (true) {const value = await reader.read(); if (value.done) return {observed: false, status: 'stream-ended-without-abort-error'}; extraBytes += value.value.byteLength; assert.ok(extraBytes <= 262144);}
      } catch (error) {return {observed: error.name === 'AbortError', name: error.name};}
    })();
    const idle = await awaitIdle('after-abort', settleMs);
    assertReleaseTransition(busy.slots, idle.slots);
    result.clientAbort = await Promise.race([clientAbort, delay(1000).then(() => ({observed: false, status: 'client-abort-observation-timeout'}))]);
    assert.equal(result.clientAbort.observed, true);
    result.serverStopObservedWithinMs = idle.atMonotonicMs - abortAt;
    assert.ok(result.serverStopObservedWithinMs <= settleMs);
    // Stable idle controls rule out an instantaneous snapshot of another task.
    for (let i = 0; i < 3; i++) {
      await delay(100); const stable = await observe('stable-idle-after-abort');
      assertReleaseTransition(busy.slots, stable.slots);
    }
    const followStart = performance.now();
    const follow = await localJson(port, '/api/generate', {timeoutMs: 15000, body: {
      model: PIN.model, prompt: 'The sum of two and three is', raw: true, stream: false,
      options: {...options, num_predict: 8}, keep_alive: '5m'
    }});
    assert.equal(follow.done, true); assert.ok(follow.eval_count > 0 && typeof follow.response === 'string' && follow.response.length > 0,
      'follow-up must perform genuine generation');
    assert.ok(await sameProcess(runner), 'recovery must use the same owned runner');
    const finalIdle = await awaitIdle('after-follow-up', 2000);
    assert.notEqual(finalIdle.slots[0].id_task, busy.slots[0].id_task, 'follow-up must be a distinct runner task');
    result.followUp = {passed: true, completedWithinMs: performance.now() - followStart,
      evalCount: follow.eval_count, doneReason: follow.done_reason, responseSha256: hash(follow.response),
      runnerTaskId: finalIdle.slots[0].id_task};
    result.passed = true;
  } catch (error) {
    result.error = {name: error.name, message: error.message};
  } finally {
    controller?.abort();
    if (reader) {void reader.cancel().catch(() => {}); reader.releaseLock();}
    if (service.exitCode === null && service.signalCode === null) service.kill('SIGTERM');
    const exit = await Promise.race([ended, delay(5000).then(() => null)]);
    if (exit === null && service.exitCode === null && service.signalCode === null) {service.kill('SIGKILL'); await ended;}
    // Only a verified original descendant instance can be cleaned up separately.
    if (runner && await sameProcess(runner)) {
      process.kill(runner.pid, 'SIGTERM');
      for (let i = 0; i < 20 && await sameProcess(runner); i++) await delay(50);
      if (await sameProcess(runner)) process.kill(runner.pid, 'SIGKILL');
    }
    await new Promise(accept => log.end(accept));
    result.cleanup = {serviceStopped: service.exitCode !== null || service.signalCode !== null,
      runnerStopped: runner ? !await sameProcess(runner) : null,
      runnerIdentityVerified: runner !== undefined};
    // Failed discovery cannot certify that a runner was stopped. Only the
    // independently observed owned process instance can substantiate cleanup.
    if (!result.cleanup.serviceStopped || result.cleanup.runnerStopped !== true) result.passed = false;
    result.serverLog = {file: basename(logsPath), sha256: hash(await readFile(logsPath))};
    result.finishedAt = new Date().toISOString();
    await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n', {mode: 0o600});
  }
  return result;
}

function argumentsFrom(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 2) {
    assert.ok(['--binary', '--models', '--output'].includes(argv[i]) && argv[i + 1] && !argv[i + 1].startsWith('--'),
      'usage: node scripts/g5-ollama-cancellation.mjs --binary ABS_PATH --models ABS_DIRECTORY --output NEW_DIRECTORY');
    assert.equal(result[argv[i].slice(2)], undefined, 'duplicate argument'); result[argv[i].slice(2)] = argv[i + 1];
  }
  assert.ok(result.binary && result.models && result.output, 'binary, models and output are required'); return result;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await measureCancellation(argumentsFrom(process.argv.slice(2)));
  console.log(JSON.stringify({kind: result.kind, passed: result.passed,
    serverStopObservedWithinMs: result.serverStopObservedWithinMs, cleanup: result.cleanup,
    evidence: 'result.json'}));
  if (!result.passed) process.exitCode = 1;
}
