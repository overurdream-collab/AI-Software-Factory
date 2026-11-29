# Independent F review — P3 historical evidence and new acceptance verifier

Date: 2026-11-29 UTC. Reviewer: independent_acceptance, separate from coordinator implementation. Reviewed source: `604d47df81a2c19261d275322196de1e560e4c53`. No remote writes or merges performed.

## Decision

**Partial acceptance of historical artifact integrity and bounded worker recovery; full P3 acceptance withheld.** Downloaded and inspected actual archive contents, not only workflow conclusions. Historical live run is not proof of simultaneous model requests or a crash during inference. New independent ten-case acceptance plans are implemented but their Docker execution awaits the coordinator's CI run. Do not conflate successful verifier controls with live artifact acceptance.

## Evidence inspected independently

- Original run `45899931096`, artifact `15155206323`, ZIP SHA-256 `53070638309f3b7109bb10f7ce64b674d97f154d7a59ee91550274e8c3c97ffd`; actual `evidence.json` inspected.
- Replay run `46000260255`, artifact `15197642785`, ZIP SHA-256 `b1113bc812e26a336cc6b4221474acad257fadb07fccdc48fd5ef1c6b473af6e`; actual `replay.json` and `replay.stderr` inspected.
- Both archive hashes match previously reported archive digests. Copies retained below `/workspace/p3-f-artifacts/`.
- Independently cloned the repository into temporary checkouts, checked out exact original base `353291288c07e937d41a67f2ea43bfd26c7697f2`, applied each retained patch, recomputed Git tree, exact changed path and canonical patch SHA-256. Both matched the recorded candidate and replay artifacts. Candidate code was not executed on the host.

| Task | Original attempt | Patch SHA-256 | Candidate tree | Historical replay |
|---|---|---|---|---|
| clamp | `21285fdc-1b50-4e50-bc6a-888a8aff17c3` | `2aa9ebd505d1f55c510d7b8f3db6c6dab96954796a265d00de4a008626326bfc` | `d6d93f9c7e403aef23688d097f2672a48c1f94d3` | baseline exit 1, candidate exit 0, 7 tests |
| sum | `40ed0ed2-abaa-4bab-be69-c67dad9c34e5` | `a19413540dc88103675e78524f143ebddea5fabaa74b19a14f3acdbedb806294` | `0d9e36f60c4a9bfe72fd51ab0c3f1e440399f6eb` | baseline exit 1, candidate exit 0, 3 tests |

Both exact serialized artifacts are bound by SHA-256 in submitted attempt journal rows. Model recorded `qwen2.5-coder:1.5b`, digest `d7372fd828518a4d38b1eb196c673c31a85f2ed302b3d1e406c4c2d1b64a0668`; Docker image `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a`.

## Actual interruption timeline and limits

- Worker two/clamp starts `1795729352801` ms; worker one/sum starts `1795729352805` ms.
- Worker one is killed at `1795729352959` ms: **154 ms after its start event and before any recorded baseline or inference event for that attempt**.
- Surviving clamp baseline ends `1795729355703`; candidate ends `1795729361758`; submission finishes `1795729361775`.
- Killed sum attempt expires `1795729367916`; replacement starts `1795729367921`, baseline ends `1795729368489`, candidate ends `1795729371822`, submission finishes `1795729371838`.
- Distinct worker PIDs, SIGKILL, survivor exit 0, replacement exit 0, stale rejection and different candidate patches are retained. Tasks end in `review`, not delivered.
- This proves concurrent processes and leases, followed by survivor and replacement repair. It **does not prove overlapping inference**: no generation start/end timestamps are retained and the killed worker did not finish its baseline. It does not prove interruption during inference, review or delivery.
- `cleaned` lists one resource UUID but the retained original artifact omits full resource snapshots and live/foreign container controls. Separate Docker control logs may prove those controls; this original archive alone does not.
- Original and replay archives retain log hashes but not raw project test stdout/stderr. Historical tests cannot be independently recounted from those archives; historical replay assertions/source and retained result JSON provide a narrower basis.
- No evidence here demonstrates 24-hour hosted operation or acceptance of an external real project.

## New independent implementation handed to coordinator

Owned additions only:

- `scripts/p3-independent-acceptance.mjs`: fixed plan mapping, exact base/artifact/journal/attempt checks, regular-file modes, exact patch/tree/path reconstruction, clean checkout, optional exact tested head plus parent checks, Docker-only candidate execution with no network/read-only filesystem/unprivileged UID, strict TAP counts, raw baseline/candidate stdout/stderr retention and SHA-256 references. It preserves the existing P2 verifier API by leaving that implementation untouched.
- `fixtures/p3-acceptance/clamp-checks.mjs` and `sum-checks.mjs`: independent 10-case plans each, outside candidate control. Includes bounds, negative/fractional/grid cases; array omission, mixed signs, fractional values and non-mutation cases. Not included in model prompts.
- `test/p3-independent-acceptance.test.mjs`: 12 explicit verifier controls, including bad artifact metadata/journal, actual verifier-owner rejection, incomplete/duplicate/skip/TODO/cancelled TAP, constant answers, missing bound/array elements, mutation, early exit and forged TAP output.

Actual verifier control command:

`/workspace/b-review-node22/node-v22.16.0-linux-x64/bin/node --test test/p3-independent-acceptance.test.mjs`

Final run: **12 tests, 12 pass, 0 fail, 0 skipped**, official Node 22.16.0 with network-enabled execution permissions. First restricted execution encountered the environment's known nested subprocess stdio issue and failed; it is not hidden or counted as a passing run. Candidate host execution in these controls is restricted to explicit handwritten fixed strings, never downloaded/model code.

API: `verifyP3Evidence({evidenceFile, repositoryPath, outputRoot, expectedBase, testedCommits})`. Default expected base is pinned to original run. Coordinator must explicitly supply a new trusted base for a fresh run. CLI: `node scripts/p3-independent-acceptance.mjs EVIDENCE OUTPUT [TRUSTED_BASE]`, optional `P3_TESTED_COMMITS_FILE` JSON task-to-head map. Outputs `acceptance.json`, per-task acceptance JSON and raw logs. Per-task results have `kind: acceptance`, verifier `p3-independent-F`, original task/attempt identity, artifact hashes, strict command/test results, runtime/image and raw-log references.

## Remaining acceptance conditions

Run the new verifier in real Docker on original or fresh exact artifacts; retain complete output and raw logs. A fresh live test must demonstrate actual overlapping inference timestamps and SIGKILL during an active generation request, then verify survivor, stale result fencing, replacement, resource cleanup and independent acceptance. Delivery recovery must use real remote side effects plus process interruption, exact-head verification and idempotent replay. Only inspected results from those runs may close the corresponding P3 subgate. No automatic merge or 24-hour service acceptance is implied.
