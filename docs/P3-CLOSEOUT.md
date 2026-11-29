# P3 bounded delivery closeout

This revision consolidates the factory implementation and the coordinator's P3 recovery changes into a reviewable candidate for `main`. It does not merge existing branches or approve production use.

## Why the extra run is required

The original successful P3 run `45899931096` retained two genuine model repairs, an expired execution attempt, a surviving worker and a replacement. Inspection of the actual archive shows the killed worker stopped 154 ms after its start event, before its baseline test completed. That run cannot establish an interruption during model generation. The coordinator replay also cannot replace independent acceptance.

## Closeout execution

Workflow `.github/workflows/p3-closeout.yml` runs only on `coord/p3-closeout-v1`:

1. Run component tests and actual process recovery controls, followed by Docker orphan cleanup with live and unrelated controls.
2. Download the original pinned P3 artifact. F's independently authored checks replay the exact patches, with ten cases per task and retained stdout/stderr hashes.
3. Start the pinned local Ollama runtime and verify the installed model digest. Two independent worker processes reach a request barrier after reproducing their respective defects.
4. Submit real streaming model requests. Kill a worker immediately after a genuine nonempty `done:false` token while its peer request remains active. Retain request timestamps, process exits, lease expiration, stale submission rejection and both recovered artifacts. This measures overlapping HTTP generation requests, not GPU parallelism.
5. F independently tests both fresh repairs. Candidate code executes only in Docker, with fixed tests staged from the verifier rather than the candidate checkout.
6. Transfer SQLite and evidence to a separate delivery job. Only this job receives repository write permissions; the model workers never receive its GitHub token.
7. Record independent reviews, create a PR for each accepted repair, kill each trusted delivery process after the remote PR exists and before SQLite records completion, wait for actual lease expiration, then reconcile the existing PR.
8. Fetch each exact PR head into a local ref, rerun F's checks on that commit, publish a head-specific check, finish durable delivery and replay without another PR.

## Acceptance and retained evidence

Source code and a green generic CI badge alone do not close this gate. Review the actual `P3 independent closeout` run and its `p3-closeout-checkpoint` and `p3-closeout-delivery-evidence` artifacts. Required evidence includes:

- Exact source/base commit, installed model digest and Docker image digest.
- Genuine unfinished-stream observation at interruption, overlapping request intervals and actual SIGKILL exit.
- Survivor and replacement completion, two distinct artifact hashes, expired attempt and stale-token rejection.
- Independent red/green logs: ten passed candidate tests for each artifact, without skips, cancellation or TODOs.
- Independent tests on each remote PR head and exact parent/tree/diff identity.
- Real delivery-process SIGKILL, reuse of remote side effects, two unique PRs, delivered SQLite records and replay.

The implementation is pending these live results at authoring time. F owns the acceptance decision; the coordinator must not substitute its own assertion.

## Operational boundary

This is a bounded fixture pilot in the owner's repository. `main` must be reviewed before merge; no automatic merge is enabled. Persistent 24-hour operation and an owner-authorized real project remain subsequent gates. Actions artifacts expire after 14 days; a reviewed summary and hashes must be retained in the evidence branch before expiration. A CI job is not a persistent service.
