# G5: server-observed Ollama cancellation

Run the bounded probe on a dedicated Linux worker:

```sh
node scripts/g5-ollama-cancellation.mjs \
  --binary /absolute/path/to/ollama \
  --models /absolute/path/to/models \
  --output /absolute/path/to/new-evidence-directory
```

The probe starts and stops its own Ollama service on a dynamically allocated
loopback port. It does not reuse or stop another service. The model must already
be installed; no download, cloud inference, paid API or application repository
change occurs in this probe. The output directory must not contain a prior
`owned-ollama.log`.

Pins: Ollama `0.40.18`, source commit
`924cc286cc592f49c481fa84e15fa60dbc75989e`, `qwen2.5-coder:1.5b` manifest
digest `d7372fd828518a4d38b1eb196c673c31a85f2ed302b3d1e406c4c2d1b64a0668`.
This Ollama revision uses llama.cpp `b12651`.

The server-side observable is the owned llama-server process's `/slots` endpoint.
The probe locates that process only through descendants of its own Ollama PID,
checks its command line for a loopback listener, and retains its PID and Linux
process start time. Parent relationships come from `/proc/*/stat`; the probe
does not require the optional `/proc/PID/task/PID/children` kernel interface.
It requires exactly one slot, with a numeric runner task ID.
The pinned upstream source exposes this endpoint by default; absence or an
unexpected schema fails the probe. `/api/ps` model presence and client abort
alone cannot pass it.

The uncancelled positive control must finish all 256 generation tokens with
`done_reason: length`. The cancellation request uses the same deterministic
raw continuation. After receiving a genuine nonempty unfinished generation
token, the probe observes the runner slot busy, records its task ID, and aborts
the client. The same runner, slot and task must become idle within five seconds
and remain idle over three further observations. A separate eight-token request
must then perform actual generation and finish using that same runner process.

`result.json` retains the timestamps, sanitized slot observations, output hashes,
positive-control metrics, cancellation latency upper bound, follow-up outcome
and cleanup result. `owned-ollama.log` is the dedicated service's log, with its
SHA-256 recorded in the result. The probe logs no arbitrary project source,
repository credentials, model prompt supplied by a candidate, or raw generated
continuation. The dedicated prompts are fixed numeric/text controls.
If the owned runner's identity could not be established, its cleanup result is
`null` (unverified), rather than reporting a successful runner stop.

A pass demonstrates observed server task release after abort and subsequent
generation on this dedicated single-slot process. It does not establish
instantaneous GPU kernel termination, behaviour under unrelated concurrent
traffic, a persistent hosted service, or 24 hours of unattended operation.
The measured delay is the time until an idle snapshot is observed, rather than
an exact internal scheduler cancellation timestamp. Any failure exits nonzero
and retains a failed result when service initialization reached the evidence
capture stage.

Upstream references:

- [Ollama runner launch and HTTP cancellation](https://github.com/ollama/ollama/blob/924cc286cc592f49c481fa84e15fa60dbc75989e/llm/llama_server.go)
- [Pinned llama.cpp version](https://github.com/ollama/ollama/blob/924cc286cc592f49c481fa84e15fa60dbc75989e/LLAMA_CPP_VERSION)
- [llama.cpp slots API](https://github.com/ggml-org/llama.cpp/blob/b12651/tools/server/README.md#get-slots-returns-the-current-slots-processing-state)
- [Task cancellation releases its slot](https://github.com/ggml-org/llama.cpp/blob/b12651/tools/server/server-context.cpp)

The focused tests exercise evidence identity and redaction controls. Their
success is not a live Ollama cancellation result.
