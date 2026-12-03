# Independent acceptance — F
Baseline: 47d5f98f46bcb82ac612266efcb336f672ddb956.
Run: node --test test/acceptance/fixture.test.mjs
The fixture is a synthetic clamp bug. Correct control is handwritten, not model-generated. It checks red/green and rejects constant-answer and early-exit mutants. It is not evidence of a real factory repair. Host-side candidate execution is restricted to these hardcoded controls; future untrusted candidates require E's isolated runner.

| Gate | Required evidence | Current decision |
|---|---|---|
| G0 | independent regression and scheduler results | Unverified |
| G1 | two processes, overlapping leases, SIGKILL, restart, stale result rejection | Unverified |
| G2 | pinned upstream evaluation and live provider invocation | Unverified |
| G3 | clean base, artifact digest and tree, live repair, sandbox and independent red/green | Unverified |
| G4 | exact PR head/tree and CI logs, interrupted push/PR recovery without duplication | Unverified |
| G5 | execution/review/delivery interruption, orphan cleanup with live and unrelated controls | Unverified |
| G6 | authorized pilot and hosted 24-hour evidence | Unverified |

No approved external pilot repository or live model evidence. Local GitHub clone probe failed DNS resolution. Do not treat this infrastructure blocker as a failed repair. Do not approve or merge based on synthetic controls. F must retain ownership of acceptance suite and verify exact candidate tree, required command exit codes, test counts and log hashes; no candidate-supplied test plan. Missing or skipped required checks prevent acceptance.

## Verified CI evidence (2026-11-25)
Head 27dfb6266283303a9c52471d35ea79f0040b73fb, CI checkout merge 469c421 into baseline 47d5f98f46bcb82ac612266efcb336f672ddb956.
- Factory CI run 45540721612, job 138958285264: npm test, 34 tests, 31 pass, 0 fail, 3 skipped. All four synthetic fixture controls passed.
- Isolated execution pilot run 45540721622, job 138958285322: node --test test/sandbox.integration.test.mjs, 3 pass, 0 fail, 0 skipped.
- Prior run 45540569286: 28 pass, 3 fail, 3 skipped; nested Node test environment polluted child output. Fixed in 27dfb62 by clearing inherited test context and checking TAP counts. No live model evidence.
- New artifact.test.mjs uses local temporary Git fixtures to test clean checkout, patch digest, candidate tree and declared path checks, plus negative controls. It is a synthetic verifier control, not yet wired to B/C. Its CI result is pending at authoring time.
- No gate G1–G6 accepted. G0 synthetic acceptance controls passed on the earlier head; integrated factory acceptance remains pending. No claim of tests run on later heads until CI logs obtained.

## Independent F status — 2026-11-29

The historical baseline decisions above remain a record of their specific revision, not the latest integrated result.

- P2 retest run `45837046097` on `45d50a4e9e05f0b237469de896e442fb130379f7` completed successfully. PR #17 was created by `github-actions[bot]`, head `6649620f09ca06019df14dc9682f5c50ea123932`. The live acceptance check `139969259846` and subsequent test/sandbox checks target that exact head and succeeded. The retained job log records `delivered`, matching `checkedCommit`, restart recovery and idempotent delivery replay. This supports bounded automatic fixture delivery; it does not establish 24-hour operation.
- Independent inspection of actual P3 run `45899931096` archive `15155206323` and replay run `46000260255` archive `15197642785` confirmed archive hashes, two exact patches, original attempt journal bindings and candidate trees. Reapplying each retained patch in a clean original-base checkout independently reproduced its tree and canonical patch hash. Historical replay recorded 7 clamp tests and 3 sum tests passing.
- Historical P3 killed worker-one only 154 milliseconds after its start event, before its recorded baseline completed. Both processes and leases overlapped; this does **not** prove simultaneous inference or a crash during generation. Both resulting tasks were left in `review`. The retained archives omit raw project test stdout/stderr, so historical test counts cannot be independently recounted from those archives alone.
- New independent verifier `scripts/p3-independent-acceptance.mjs` fixes F-owned plans with 10 cases each for clamp and sum. It checks original task/attempt identity and journal binding, exact base/path/patch/tree, regular source mode, optional actual delivery head and parent, strict complete TAP results, and Docker-only execution with retained raw logs and hashes. Existing P2 verification remains unchanged.
- The verifier's handwritten controls passed 14/14 with zero failures/skips, including rejection of constants, omission, mutation, early exit, forged TAP, malformed metadata and self-verification. Offline audit containers have a random verifier-labelled name and exact-name removal in a finally block after Docker client success, timeout or failure; this is not durable recovery after a SIGKILL of the verifier itself. These are verifier controls, **not live artifact acceptance**. The new Docker acceptance plans, fresh overlapping inference/crash trial and interrupted remote delivery remain pending actual CI evidence at this revision.

No P3 completion, automatic merge, hosted continuous-operation acceptance or real external-project delivery is asserted by this status update. Each later acceptance decision must identify the exact revision/run and inspected evidence.
