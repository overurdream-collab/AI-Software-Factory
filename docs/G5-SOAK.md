# Current-environment trial cycle

`scripts/g5-soak-cycle.mjs` performs one bounded **repair-review-reconcile-existing-prs** cycle. The supervisor supplies a distinct state directory for every scheduled cycle and imposes the measured trial duration. A cycle is not a 24-hour result.

```sh
node scripts/g5-soak-cycle.mjs \
  --state /absolute/trial/cycle-0001 \
  --repository /absolute/trusted/control-repository \
  --image sha256:PINNED_DIGEST \
  --port 11434
```

The trusted controller uses Ollama `0.40.18` and the installed `qwen2.5-coder:1.5b` digest. Two actual repairs run in separate B workspaces with D leases and E Docker isolation. The disposable repair base remains `4ea4d40ad36739b6d5131a645df1adf3b177c3ca`; the controller revision is recorded separately. Goals match the original P3 goals. Every cycle has its own SQLite store and unique execution attempts.

F's current independent plans verify the actual new patches and the exact fetched PR heads. The public GitHub adapter can perform only approved GET metadata operations in `overurdream-collab/AI-Software-Factory`, never forwards credentials, refuses redirects and enforces a request budget. C reconciles PR #28/#29 only when their exact base, source tree, head and successful existing check match the freshly repaired and independently reviewed artifacts. It records the reuse of those existing PRs. **No new PR is created and no GitHub write is possible in this trial mode.**

A different generated patch/tree, changed/closed/ambiguous PR, missing check, API rate limit or unavailable service fails the cycle. The controller never substitutes the historical fix for model output and never changes an artifact to fit an existing PR. New GitHub delivery on a persistent host requires separately provisioned scoped credentials.

The immutable `result.json` identifies success/failure, failing phase, elapsed time, actual reviews and existing delivery references. `evidence.json`, independent raw logs and sanitized logical state remain outside disposable workspaces. Raw SQLite contains internal expired lease credentials and must not be published. A partially interrupted cycle cannot silently regenerate in place; the supervisor records interruption, reconciles its registered resources and schedules a separate cycle. Existing completed cycle results are returned without repeating work.

This mode measures real repeated repairs, isolated acceptance, durable state and reconciliation in the selected environment. It does not establish new remote delivery, an external project, fixed-server availability, uninterrupted 24-hour operation or acceptance of the complete factory. The supervisor must retain actual start/end times, host/process identity, gaps and failures and make the final duration decision only after measurement.
