import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {SQLiteStore} from '../src/sqlite-store.mjs';
import {enqueueSpec} from '../src/attempt-store.mjs';
import {claim, submit, failExecution} from '../src/leases.mjs';
import {withHeartbeat} from '../src/heartbeat.mjs';
import {executeLiveRepository} from '../src/repository-worker.mjs';
import {createReconciler} from '../src/reconciler.mjs';
import {git} from '../src/workspace.mjs';

const repository = 'overurdream-collab/AI-Software-Factory';
const model = 'qwen2.5-coder:1.5b';
const ttl = 15000;
const hash = value => createHash('sha256').update(value).digest('hex');
const definitions = [
  ['clamp', 'fixtures/p2-clamp/clamp.mjs', 'fixtures/p2-clamp/checks.mjs',
    'Fix clamp(value, lower, upper) to enforce BOTH bounds: return lower below the lower bound, upper above the upper bound, and the original value inside the interval. Preserve the named ES module export clamp.'],
  ['sum', 'fixtures/p3-sum/sum.mjs', 'fixtures/p3-sum/checks.mjs',
    'Fix sum(values) so every numeric element contributes exactly once, including the first and last; return zero for an empty array. Preserve the named ES module export sum.']
];

// Trusted transport instrumentation only. Candidate bytes are never logged or
// replaced: actual Ollama NDJSON is assembled into the provider's JSON envelope.
export function observedStreamingTransport({fetchImpl = fetch, emit, beforeFirstRequest = async () => {}}) {
  let sequence = 0;
  return async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/generate');
    const input = JSON.parse(options.body);
    assert.equal(input.stream, false);
    const requestId = randomUUID();
    if (++sequence === 1) await beforeFirstRequest(options.signal);
    options.signal.throwIfAborted();
    const startedAt = Date.now();
    const pending = fetchImpl(url, {...options, body: JSON.stringify({...input, stream: true})});
    // Attach immediately while the IPC event is flushed; await below still
    // propagates transport failure to the real provider.
    void Promise.resolve(pending).catch(() => {});
    await emit({kind: 'model-request-start', requestId, at: startedAt});
    let reader;
    try {
      const response = await pending;
      if (!response.ok || !response.body) {
        await emit({kind: 'model-request-error', requestId, at: Date.now()});
        return response;
      }
      reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8', {fatal: true});
      let buffer = '', output = '', total = 0, firstToken = false, final;
      const consume = async line => {
        if (!line.trim()) return;
        assert.equal(final, undefined, 'data after model done');
        const part = JSON.parse(line);
        assert.equal(typeof part.response, 'string', 'invalid model stream');
        assert.equal(typeof part.done, 'boolean', 'invalid model stream state');
        output += part.response;
        assert.ok(Buffer.byteLength(output) <= 65536, 'model response size limit');
        if (!part.done && part.response.length && !firstToken) {
          firstToken = true;
          await emit({kind: 'model-first-token', requestId, at: Date.now(), done: false});
        }
        if (part.done) final = part;
      };
      while (true) {
        options.signal.throwIfAborted();
        const {value, done} = await reader.read();
        if (done) break;
        total += value.byteLength;
        assert.ok(total <= 4 * 1024 * 1024, 'model stream size limit');
        buffer += decoder.decode(value, {stream: true});
        let newline;
        while ((newline = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          await consume(line);
        }
      }
      buffer += decoder.decode();
      await consume(buffer);
      assert.ok(firstToken && final?.done === true, 'incomplete genuine model stream');
      options.signal.throwIfAborted();
      await emit({kind: 'model-request-done', requestId, at: Date.now(),
        responseSha256: hash(output), evalCount: final.eval_count, evalDuration: final.eval_duration});
      return new Response(JSON.stringify({...final, response: output}), {
        status: response.status, headers: {'content-type': 'application/json'}
      });
    } catch (error) {
      await emit({kind: 'model-request-error', requestId, at: Date.now()});
      throw error;
    } finally {
      if (reader) {
        // Cancellation must not prevent deadline/caller cleanup.
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
  };
}

async function send(message) {
  assert.ok(process.send && process.connected, 'trusted coordinator IPC required');
  await new Promise((resolveSend, reject) => process.send(message, error => error ? reject(error) : resolveSend()));
}

function waitForRelease(signal) {
  signal.throwIfAborted();
  return new Promise((resolveRelease, reject) => {
    const clear = () => {process.off('message', message); signal.removeEventListener('abort', abort);};
    const message = value => {if (value?.kind === 'release-model-request') {clear(); resolveRelease();}};
    const abort = () => {clear(); reject(signal.reason);};
    process.on('message', message);
    signal.addEventListener('abort', abort, {once: true});
  });
}

async function worker(root, imageDigest, owner) {
  const store = new SQLiteStore(join(root, 'state.sqlite'));
  let task;
  try {
    task = await store.transact(s => claim(s, 'dev', owner, Date.now(), ttl, 2));
    assert.ok(task, 'a distinct authorized task is required');
    const spec = await store.transact(s => s.specs[task.id]);
    const definition = definitions.find(row => row[0] === task.id);
    const work = join(root, owner); await mkdir(work, {recursive: true});
    const emit = event => send({...event, owner, taskId: task.id, attemptId: task.attemptId});
    const fetchImpl = observedStreamingTransport({emit, beforeFirstRequest: async signal => {
      if (owner === 'worker-replacement') return;
      // Install the listener before notifying the coordinator to avoid lost releases.
      const released = waitForRelease(signal);
      await emit({kind: 'model-request-ready', at: Date.now()});
      await released;
    }});
    const artifact = await withHeartbeat({store, task, owner, clock: Date.now, ttl, deadlineMs: 300000,
      operation: (_task, signal) => executeLiveRepository({spec, attemptId: task.attemptId,
        leaseToken: task.token, owner, store, repositoryPath: resolve('.'), root: work,
        testPlan: {id: spec.testPlanId, commands: [{argv: ['node', '--test', '--test-reporter=tap', definition[2]], cwd: '.'}]},
        runnerLimits: {timeoutMs: 60000, memoryMb: 256, cpus: 1, pids: 64, maxOutputBytes: 262144},
        imageDigest, providerConfig: {model, timeoutMs: 180000, fetchImpl}, approvedRepositories: [repository], signal})});
    await store.transact(s => submit(s, task.id, task.token, artifact, Date.now()));
  } catch (error) {
    if (task) await store.transact(s => failExecution(s, task.id, task.token, Date.now()));
    throw error;
  } finally {
    store.close();
    if (process.connected) process.disconnect();
  }
}

async function coordinator(root, imageDigest) {
  await mkdir(root, {recursive: true, mode: 0o700});
  const store = new SQLiteStore(join(root, 'state.sqlite'));
  const children = [], modelEvents = [], requests = new Map();
  const ready = new Set();
  let baseCommit, digest, serverVersion, victim, interruptedRequest, killAt, killedTask,
    staleRejected = false, cleaned = [], results = [], passed = false, interruptionError;
  const write = value => writeFile(join(root, 'evidence.json'), JSON.stringify(value, null, 2) + '\n', {mode: 0o600});
  const snapshot = () => store.transact(s => ({
    tasks: s.tasks.map(({id, state, artifact, attemptId, attempts, failure}) => ({id, state, artifact, attemptId, attempts, failure})),
    attempts: (s.attempts ?? []).map(({token, ...attempt}) => attempt),
    events: s.repositoryEvidence ?? [],
    resources: (s.resources ?? []).map(({leaseToken, ...resource}) => resource)
  }));
  const waitFor = async (operation, timeoutMs = 180000) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (interruptionError) throw Error(interruptionError);
      const value = await operation(); if (value) return value;
      if (children.some(child => child.failed)) throw Error('live worker exited unexpectedly');
      await delay(25);
    }
    throw Error('live control deadline exceeded');
  };
  const run = owner => {
    const child = {owner, p: spawn(process.execPath, [fileURLToPath(import.meta.url), 'worker', owner],
      {stdio: ['ignore', 'inherit', 'inherit', 'ipc']})};
    child.done = new Promise(resolveDone => {
      child.p.once('error', () => {child.failed = true; resolveDone({owner, pid: child.p.pid, error: 'spawn-error'});});
      child.p.once('exit', (code, signal) => {
        if (code !== 0 && signal !== 'SIGKILL') child.failed = true;
        resolveDone({owner, pid: child.p.pid, code, signal});
      });
    });
    child.p.on('message', event => {
      if (!event || event.owner !== owner || !['model-request-ready', 'model-request-start',
        'model-first-token', 'model-request-done', 'model-request-error'].includes(event.kind)) return;
      const receivedAt = Date.now();
      modelEvents.push({...event, receivedAt});
      if (event.kind === 'model-request-ready') {
        ready.add(owner);
        if (ready.has('worker-one') && ready.has('worker-two')) {
          for (const peer of children.filter(x => x.owner !== 'worker-replacement')) {
            if (peer.p.connected) {
              try {peer.p.send({kind: 'release-model-request'}, error => {
                if (error) interruptionError = 'worker IPC release failed';
              });} catch {interruptionError = 'worker IPC release failed';}
            }
          }
        }
      }
      if (event.kind === 'model-request-start') requests.set(event.requestId, {...event, active: true});
      if (['model-request-done', 'model-request-error'].includes(event.kind)) {
        const request = requests.get(event.requestId); if (request) Object.assign(request, {active: false, endedAt: event.at});
      }
      if (event.kind === 'model-first-token' && !victim && owner !== 'worker-replacement') {
        const active = [...requests.values()].filter(request => request.active);
        const peer = active.find(request => request.owner !== owner && request.owner !== 'worker-replacement');
        if (peer && active.some(request => request.requestId === event.requestId)) {
          // Kill immediately in the genuine unfinished-stream callback, without an
          // intervening state read or artificial response-holding barrier.
          victim = child;
          killAt = Date.now();
          interruptedRequest = {requestId: event.requestId, taskId: event.taskId, attemptId: event.attemptId,
            firstTokenAt: event.at, peerRequestId: peer.requestId, peerOwner: peer.owner,
            bothRequestsObservedActiveAt: receivedAt, scope: 'overlapping HTTP generation requests; victim emitted a genuine done:false token; no GPU parallelism claim'};
          if (!child.p.kill('SIGKILL')) interruptionError = 'SIGKILL was not delivered';
        }
      }
    });
    children.push(child);
    return child;
  };
  try {
    baseCommit = (await git(resolve('.'), ['rev-parse', 'HEAD'])).trim();
    const prior = await store.transact(s => s.tasks.length);
    if (prior) {
      const retained = JSON.parse(await readFile(join(root, 'evidence.json'), 'utf8'));
      assert.equal(retained.passed, true, 'an incomplete run cannot silently regenerate');
      assert.equal(retained.baseCommit, baseCommit);
      assert.equal(retained.imageDigest, imageDigest);
      const state = await snapshot();
      assert.equal(state.tasks.length, 2);
      for (const task of state.tasks) {
        assert.ok(['review', 'accepted'].includes(task.state));
        assert.equal(task.artifact, retained.tasks.find(row => row.id === task.id)?.artifact);
      }
      console.log(JSON.stringify({phase: 'p3-live-checkpoint-restored', baseCommit, regenerated: false}));
      passed = true;
      return;
    }
    const metadata = async path => {
      const response = await fetch('http://127.0.0.1:11434' + path,
        {redirect: 'error', signal: AbortSignal.timeout(5000)});
      assert.ok(response.ok); return response.json();
    };
    const [tags, version] = await Promise.all([metadata('/api/tags'), metadata('/api/version')]);
    digest = tags.models.find(row => row.name === model || row.model === model)?.digest;
    assert.match(digest ?? '', /^[a-f0-9]{64}$/); serverVersion = version.version;
    for (const [id, path, , goal] of definitions) await store.transact(s => enqueueSpec(s, {
      version: 1, id, role: 'dev', deps: [], repository, baseCommit, allowedPaths: [path],
      goal: goal + ' Return only complete JavaScript source. Do not change tests.', testPlanId: 'p3-' + id,
      limits: {maxAttempts: 2, maxReviewAttempts: 3, deadlineMs: 300000, maxPatchBytes: 16384}
    }));
    run('worker-one'); run('worker-two');
    await waitFor(() => victim);
    assert.equal(interruptionError, undefined);
    const killed = await victim.done;
    assert.equal(killed.signal, 'SIGKILL'); results.push(killed);
    const survivor = children.find(child => child !== victim);
    assert.equal(survivor.p.exitCode, null, 'the other repair process must still be alive at interruption');
    killedTask = await store.transact(s => structuredClone(s.tasks.find(task => task.worker === victim.owner)));
    assert.equal(killedTask.attemptId, interruptedRequest.attemptId);
    assert.equal(killedTask.state, 'running');
    await waitFor(() => Date.now() >= killedTask.expiresAt);
    cleaned.push(...await createReconciler({store})());
    const replacement = run('worker-replacement');
    await waitFor(() => store.transact(s => s.tasks.some(task => task.id === killedTask.id && task.attemptId !== killedTask.attemptId)));
    await assert.rejects(store.transact(s => submit(s, killedTask.id, killedTask.token, 'stale', Date.now())), /invalid or expired lease/);
    staleRejected = true;
    const completed = await Promise.all([survivor.done, replacement.done]);
    results.push(...completed);
    assert.ok(completed.every(result => result.code === 0), 'both repairs must finish');
    cleaned.push(...await createReconciler({store})());
    const evidence = await snapshot();
    assert.equal(evidence.tasks.filter(task => task.state === 'review').length, 2);
    assert.ok(evidence.attempts.some(attempt => attempt.attemptId === killedTask.attemptId && attempt.state === 'expired'));
    assert.notEqual(JSON.parse(evidence.tasks[0].artifact).patchSha256, JSON.parse(evidence.tasks[1].artifact).patchSha256);
    assert.equal(evidence.resources.filter(resource => resource.cleanedAt === undefined).length, 0,
      'all registered Docker resources must be cleaned');
    assert.ok(!modelEvents.some(event => event.requestId === interruptedRequest.requestId && event.kind === 'model-request-done'),
      'victim must not report completed generation before interruption');
    const peerRequest = requests.get(interruptedRequest.peerRequestId);
    assert.ok(peerRequest?.endedAt >= killAt,
      'peer completion timestamp must confirm request overlap through SIGKILL, not only queued IPC observations');
    assert.ok(killAt > Math.max(peerRequest.at, requests.get(interruptedRequest.requestId).at),
      'overlapping request interval must be positive');
    passed = true;
    await write({version: 1, passed, baseCommit, imageDigest, model, digest, serverVersion,
      results, killAt, interruptedRequest, cleaned, staleRejected, modelEvents, ...evidence,
      requestIntervals: [...requests.values()].map(request => ({...request,
        ...(request.requestId === interruptedRequest.requestId ? {endedAt: killAt, endedBy: 'client-SIGKILL'} : {})})),
      independentAcceptance: false, deliveryVerified: false, continuous24HoursVerified: false});
    console.log(JSON.stringify({phase: 'p3-live-stream-interruption-recovered', baseCommit,
      killedTaskId: killedTask.id, twoDistinctArtifacts: true, staleRejected, independentAcceptance: false}));
  } catch (error) {
    await write({version: 1, passed: false, baseCommit, imageDigest, model, digest, serverVersion,
      results, killAt, interruptedRequest, cleaned, staleRejected, modelEvents, error: error.name,
      ...await snapshot(), independentAcceptance: false, deliveryVerified: false, continuous24HoursVerified: false});
    throw Error('P3 live closeout control failed; inspect sanitized evidence.json');
  } finally {
    for (const child of children) if (child.p.exitCode === null && child.p.signalCode === null) child.p.kill('SIGKILL');
    await Promise.all(children.map(child => child.done));
    if (!passed && children.length) {
      // Only this fixture's dead children are stopped; the reconciler retains
      // ownership/immutable-ID checks and waits for their real lease expiry.
      const expires = await store.transact(s => Math.max(Date.now(), ...s.tasks
        .filter(task => task.state === 'running').map(task => task.expiresAt)));
      await delay(Math.max(0, expires - Date.now() + 25));
      try {
        cleaned.push(...await createReconciler({store})());
        const retained = JSON.parse(await readFile(join(root, 'evidence.json'), 'utf8'));
        const finalState = await snapshot();
        await write({...retained, cleaned, ...finalState,
          failureCleanupVerified: finalState.resources.every(resource => resource.cleanedAt !== undefined)});
      } catch {
        // Keep the failure snapshot instead of replacing the original failure
        // with untrusted Docker error text. No success can be returned.
      }
    }
    store.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.ok(process.env.P3_STATE_DIR, 'P3_STATE_DIR must explicitly name an evidence directory');
  assert.match(process.env.P3_IMAGE_DIGEST ?? '', /^sha256:[a-f0-9]{64}$/);
  const root = resolve(process.env.P3_STATE_DIR);
  if (process.argv[2] === 'worker') await worker(root, process.env.P3_IMAGE_DIGEST, process.argv[3]);
  else await coordinator(root, process.env.P3_IMAGE_DIGEST);
}
