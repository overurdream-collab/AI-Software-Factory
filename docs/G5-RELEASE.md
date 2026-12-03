# G5 bounded hardening and current-environment trial

The owner selected the current Cloud environment for a measured 24-hour trial before migration to a permanent server. The trial clock starts when the supervisor actually starts. Previous days of development do not count toward it.

## Verified implementation

- Durable checkout/staging ownership, identity-checked cleanup after process loss and evidence retention before removal.
- F's assertions run in a different process from candidate code. Trusted worker and candidate source bytes are captured before evaluation so writable runtime files cannot replace later test cases. The legacy seven-case P2 verifier uses the same boundary.
- F's whole verification session and phase containers have durable SQLite leases. A real SIGKILL during candidate evaluation was followed by actual expiry, stale-result rejection, orphan cleanup, preservation of live/foreign controls and independent re-verification without model regeneration.
- Final GitHub PR identity is rechecked, including repository and branch names; unchanged commit IDs alone are insufficient.
- Execution/review/delivery progress is distinguished from daemon liveness. Stop controls, budgets and an external supervisor enforce the trial boundary.
- Server-side Ollama cancellation was observed using the same owned runner/slot/task, followed by a successful real generation. This measures an observed release bound, not internal GPU timing.

## Actual checks before source publication

- General suite: 169 tests, 165 passed, 0 failed, 4 Docker-dependent skips.
- Separate real Docker suite: 4 passed, 0 failed, 0 skipped.
- Actual whole-F interruption/recovery: both ten-case repaired artifacts passed, five audit containers and both registered verifier workspaces cleaned; no model regeneration.
- Dedicated Ollama cancellation: positive 256-token control, busy-to-idle transition after abort, three stable idle observations and a real eight-token follow-up on the same owned process. Raw evidence is retained outside the checkout.
- Additional process boundary tests use a durable synthetic remote and are explicitly labelled; they do not invent live GitHub failure evidence.

## Trial scope and launch

The current host has no provisioned credentials for a permanent GitHub writer. The trial therefore performs real local model repairs and independent verification, followed by read-only reconciliation of the existing reviewed fixture PRs. No new PR is created by this trial. If a newly generated repair differs from the existing PR's exact Git tree, or public GitHub access fails, that cycle records a failure/pending reconciliation instead of altering the repair or claiming delivery.

Use a clean pinned checkout, the official Node 22 executable, the pinned image and an owned local Ollama service. Start the supervisor with `umask 022`; private state and logs still use explicit `0600`/`0700` modes. This makes intended container staging permissions independent of the Cloud shell's restrictive default. Keep all state and the command file outside candidate and control checkouts.

The command-file schema and launch arguments are documented in `G5-SUPERVISOR.md`; cycle setup is in `G5-SOAK.md`. Run at most one two-task cycle per hour, at most 24 cycles, for 86,400 actual seconds. The supervisor records wall time, monotonic active time, host boot identity, source/configuration fingerprints, completed cycles and interruptions. It rechecks source integrity before every cycle. A restart or short smoke test cannot claim a continuous 24-hour pass.

Creating the state directory or starting a process is not a pass. Inspect `manifest.json`, each `cycles/NNN/result.json`, raw F logs, sanitized SQLite summaries and the final `result.json`. An operator can create `STATE/STOP` to stop the trial. The supervisor terminates only its verified process group; resource cleanup remains governed by durable ownership and lease eligibility.

This revision is a reviewable proposal for G5 hardening. Permanent-host acceptance, new GitHub-write credentials, the full outage/reboot matrix and an authorized real-project delivery remain separate requirements. No automatic merge or production deployment occurs.
