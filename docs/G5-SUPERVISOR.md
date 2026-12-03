# Current-environment 24-hour trial supervisor

This supervisor measures a trial in the selected environment. It does not make
that environment a persistent server and does not infer successful duration
from a shortened control run. Its cycle mode is explicitly
`repair-review-reconcile-existing-prs`: actual repairs and independent checks,
followed by read-only reconciliation of existing reviewed PRs. It does not
provision GitHub credentials or certify new PR creation.

Create a trusted command JSON outside the checkout:

```json
{
  "version": 1,
  "mode": "repair-review-reconcile-existing-prs",
  "sourceCommit": "EXACT_40_CHARACTER_COMMIT",
  "cwd": "/absolute/clean/control/checkout",
  "argv": [
    "/absolute/path/to/node",
    "/absolute/clean/control/checkout/scripts/g5-soak-cycle.mjs",
    "--state", "{cycleDir}",
    "--repository", "/absolute/clean/control/checkout",
    "--image", "sha256:PINNED_DIGEST",
    "--port", "11434"
  ]
}
```

The source checkout must be clean and still at the configured commit. The cycle
entrypoint must be tracked inside it. The placeholder is an entire argv element,
not shell syntax; commands are spawned without a shell. Configure the dedicated
local Ollama service separately, using a pinned model/runtime. Do not put secrets
in this command file.

```sh
node scripts/g5-soak-supervisor.mjs \
  --state /absolute/private/trial-state \
  --command-file /absolute/private/trial-command.json \
  --duration-seconds 86400 --interval-seconds 3600 \
  --max-cycles 24 --grace-seconds 15
```

Keep the supervisor execution session alive. `manifest.json` and an append-only
`journal.jsonl` retain UTC timestamps, monotonic active elapsed time, Linux boot
identity, process identities, cycles, source/config hashes and restart gaps.
Each cycle has separate raw logs and a state directory. Heartbeats are retained
at least every minute; completed cycle metadata is persisted immediately.
Supervisor logs are bounded, cycle stdout/stderr each have a 1 MiB bound, and
the trial state has a 256 MiB budget. A budget violation stops the trial rather
than silently discarding evidence.

Write a file named `STOP` inside the trial state to stop accepting new cycles.
SIGTERM/SIGINT and the measured deadline also stop the supervisor. An active
owned process group receives TERM, then KILL after the configured grace if it
does not cooperate. The dedicated model service is outside that process group
and is not stopped by the supervisor. Docker resources remain governed by their
durable lease/resource reconciler.

Restart with exactly the same command and settings to resume a crashed trial.
The controller lock checks Linux boot ID, PID and process start ticks; it never
kills a process with an unverified identity. A genuine supervisor restart is
recorded as an interruption with uncertain continuity, even if the state files
survived. It is not counted as a continuous 24-hour pass. A completed trial
requires a new state directory.

`result.json.passedContinuous24Hours` becomes true only after at least 86,400
real monotonic active seconds (86,400,000 ms), a full requested duration,
no recorded interruptions, and the required successful cycles. Short smoke
runs retain a false duration decision. Results report mode limitations and
`newGitHubDeliveryVerified: false` explicitly. Review original cycle results,
test logs and remote identity before accepting the trial; a supervisor manifest
is not an independent project or production acceptance decision.
