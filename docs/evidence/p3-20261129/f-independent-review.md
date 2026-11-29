# Independent F acceptance — bounded P3 closeout

Decision date: 2026-11-29 UTC. Reviewer: independent_acceptance (F), separate from implementation/coordinator. **Decision: PASS for the bounded P3 fixture execution, active streamed generation interruption/recovery, independent exact-artifact and exact-head acceptance, and interrupted GitHub PR delivery/replay demonstrated below.** This is not acceptance of all G5 requirements, 24-hour hosted operation or a real external-project delivery.

## Exact revision and inspected sources

- Source commit: `4ea4d40ad36739b6d5131a645df1adf3b177c3ca`; source tree `037537dfdbadc4023e916ff7851529ccc2f2d386` supplied by coordinator (tree identity is source preparation evidence, distinct from candidate trees checked below).
- Workflow: https://github.com/overurdream-collab/AI-Software-Factory/actions/runs/46304663436
- Live job `141477150515`: completed success. Delivery job `141477615081`: completed success. Both jobs identify the exact source commit above.
- Downloaded and inspected actual checkpoint artifact `15327810547`, ZIP SHA-256 `0421b21ca3e76e04d14801097e0237c9f775d6d4ae23fa9edd2c34269cde5a9c`.
- Downloaded and inspected actual final artifact `15327825329`, ZIP SHA-256 `656f269fd0909a6d7d43d13955ccb2243b70bf47b81c7e8a5f5ba8f7436fa4b0`.
- Inspected `evidence.json`, `delivery-result.json`, `delivery-crashes.json`, SQLite payload, F original/fresh/head acceptance reports and raw baseline/candidate stdout/stderr. Recomputed archived raw log hashes. Inspected actual GitHub PR metadata, commit trees/parents, exact-head check results and all-state branch/base PR queries through GitHub API.
- Historical evidence review remains in `/workspace/p3-f-independent-review.md`. The historical 154 ms interruption limitation is superseded only by the new bounded run, not retroactively corrected in the historical run.

## Live execution and interruption

Actual model `qwen2.5-coder:1.5b`, model digest `d7372fd828518a4d38b1eb196c673c31a85f2ed302b3d1e406c4c2d1b64a0668`. Runtime installation checksum and model-digest validation steps succeeded in inspected logs. Pinned Docker image digest `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a`.

Two separate worker PIDs `5895` and `5896` acquired distinct tasks/attempts. Their generation HTTP requests both started at `1795982893113` ms. Victim sum request `0342d2c2-76e7-4e1e-b75a-fe3a262bc214` emitted a genuine `done:false` response token at `1795982898460`; SIGKILL is recorded at the same millisecond. No model-request-done event exists for the victim request. The peer clamp request completed at `1795982899822`, 1,362 ms after interruption. Independently calculated overlapping request interval: **5,347 ms**.

This supports overlapping active generation HTTP streams and killing a client worker during an unfinished stream. It does not certify simultaneous GPU computation, scheduler fairness or server-side cancellation latency.

Victim execution attempt `4736dc9d-6cc1-4af0-b292-2ff3d57636e0` expired; stale submission was rejected. Surviving worker exited 0. Replacement PID `6499` ran sum with new attempt `4b35be4f-bb9b-4a25-85a4-dba5a2e8b944` and exited 0. Original SQLite and artifact task identity/journal hashes were independently matched. Five recorded worker Docker resources all have `cleanedAt`. No worker Docker container was active at the inference interruption; orphan-container removal with live/foreign preservation is separately covered by the real Docker integration control, not falsely inferred from this generation interruption.

## Independent repair and exact-head acceptance

F authored the two ten-case trusted plans independently of the implementer. Candidate code is staged with these fixed checks and executed only inside pinned, network-disabled, read-only, unprivileged Docker containers. Raw logs are retained in the artifacts. The candidate cannot supply the acceptance test plan. Existing P2 API was preserved.

Both historical retained artifacts, both fresh artifacts, and both actual remote PR heads passed the ten-case-per-task F suite. These are repeated checks of two plans, not sixty distinct acceptance cases. Each baseline ran ten cases: 3 pass, 7 fail. Each corresponding candidate/head ran ten cases: 10 pass, 0 fail, 0 cancelled, 0 skipped, 0 TODO; command exit 0. Raw stdout/stderr hashes matched the report. Strict TAP parsing and malicious fixed controls reject constants, omissions, mutation, early exit and forged TAP output.

| Task | Execution attempt | Patch SHA-256 | Independently reproduced tree | Actual remote head | Exact-head check |
|---|---|---|---|---|---|
| clamp | `3a02061c-dffe-46a3-a6b2-9b84c8922a01` | `ac6594524ba6562c6671212af22ea14991b5e74c7a8f3450ce7e97076d69e6a7` | `685375bf85a4e0be0c39829c89a49730a7115a5f` | `e12e5de444a25adc49e7d6605d4f2bcb137f5c6b` | `141478298482`, success |
| sum | `4b35be4f-bb9b-4a25-85a4-dba5a2e8b944` | `a19413540dc88103675e78524f143ebddea5fabaa74b19a14f3acdbedb806294` | `a9ae38e3093cd41c87ff4a8fb9ade3ecdee37fd0` | `fabffe6b52b9478943e7e41a979c206997b1004b` | `141478300471`, success |

For each fresh patch F independently cloned a clean checkout, applied the exact retained patch, recomputed canonical diff SHA-256 and Git tree and matched them. GitHub API confirms each delivered head has that exact tree and exactly one parent: the source base `4ea4d40...`. F head acceptance was run by checking out the actual fetched head, not by trusting a merge-test SHA or merely assuming patch equivalence. Final SQLite has both tasks `accepted`; passed review attempts owned by `p3-independent-F` bind the original execution artifact hashes. Implementation owners differ from F.

## Interrupted real GitHub delivery and durable state

PR https://github.com/overurdream-collab/AI-Software-Factory/pull/28 and PR https://github.com/overurdream-collab/AI-Software-Factory/pull/29 were created by `github-actions[bot]`. Both are open, non-draft, unmerged and target `coord/p3-closeout-v1`; neither targets main directly. API metadata confirms the exact heads listed above.

The source places an actual subprocess crash boundary after remote PR side effects return and before durable finish, while SQLite retains a live `delivering` lease. Final evidence records SIGKILL at this boundary for each task, real lease expiry, successful recovery, exact-head checking and replay. Inspected delivery job completed this source path successfully. The final original SQLite payload independently confirms both delivery rows `delivered` with matching `commitSha`/`checkedCommit`, expected PR number and exact-head check ID. There is no active `failure`; earlier required-check failures remain only in `failureHistory`.

All-state GitHub API queries by exact branch and base returned **one PR per task**, matching #28/#29. Retained results record replay returning the same commit and PR. This accepts the tested interrupted remote-PR-to-durable-finish boundary, not all possible GitHub API failure boundaries or production credential schemes.

## Actual test results

Inspected live job logs report:

- General suite: 132 tests, 128 pass, 0 fail, 4 skipped.
- Separate real Docker suite: 4 tests, 4 pass, 0 fail, 0 skipped. It logs SIGKILL, expiry, orphan removal, preserved live/foreign containers and completed replacement.
- F verifier control tests: 14 pass, 0 fail, 0 skipped (included in the general suite, not an additional unique count).
- Independent artifact and exact-head plans: 10 clamp + 10 sum, all pass for each checked pair, with failing full-suite baselines as described above.

## Residual requirements and release boundary

1. **G5 remains partial:** no actual SIGKILL of F during a verifier sandbox run with durable ownership reconciliation was demonstrated. F's new random-name `finally` cleanup covers client errors/timeouts and normal unwinding, not SIGKILL of the entire verifier. Existing review recovery controls do not substitute for this missing full live interruption demonstration.
2. No broad failure matrix across every execution/review/push/check publication/delivery boundary, prolonged outage, host reboot, concurrent controllers or large workloads is established by this single bounded run.
3. **24-hour hosted continuous operation is unverified**, explicitly false in retained final evidence. No unattended ongoing service or future scheduled follow-up is implied.
4. Both tasks are disposable clamp/sum fixtures in the authorized factory repository. No real external-project or production deployment acceptance is established. No paid model API was used in this tested path.
5. Main integration still requires review/merge of the consolidated change. This report does not authorize or perform an automatic merge. Fix PRs #28/#29 remain separate and unmerged.
6. GitHub artifacts have finite retention (14 days). Preserve sanitized permanent evidence and raw test logs as needed; do not publish the entire raw SQLite database, which retains expired lease tokens and internal state, as public permanent evidence.

**Release recommendation:** the bounded P3 execution-to-reviewed-PR pilot is accepted and the consolidated implementation can be marked ready for human review. Proceed to the remaining verifier interruption/durable cleanup and continuous-runtime stage with the limits above recorded. Do not label the entire factory complete or 100% reliable.
