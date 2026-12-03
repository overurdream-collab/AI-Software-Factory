# Unified manager delivery

The bounded `build-delivery` profile connects one owner brief to a real manager plan, the repository worker, independent Docker acceptance and Chromium checks, the security gate, and a GitHub review PR. It qualifies the existing task-list app repair scope. It does not grant arbitrary repository, shell, deployment, or payment authority.

`vhq/delivery/bridge.mjs` reuses the existing fenced `deliverDurable` implementation. It requires an exact source revision, the accepted task and artifact hash in the private SQLite checkpoint, the approved independent F review, and a browser attestation for the same tree and patch. A context success label without the matching persisted browser record is rejected. Before declaring delivery it verifies the remote PR head with F, publishes an exact-head check, and rechecks branch, PR, base, and check identities. Retries reconcile the deterministic branch and existing PR.

A missing trusted host GitHub writer credential produces `accepted-awaiting-delivery`, with `published:false`. The manager remains blocked at its delivery step. It can reconcile that same step in a fresh process after credentials become available; it does not regenerate the accepted code or submit a second task.

For a locally configured runtime, set absolute `FACTORY_STATE_ROOT`, the current trusted `GITHUB_REF_NAME`, an available pinned `VHQ_CODING_IMAGE_DIGEST`, and `FACTORY_BRIEF`. Run:

```sh
node vhq/delivery/run-manager.mjs generate
```

Generation rejects an inherited GitHub writer token. The qualified model, Docker image and Chromium must already be available. The source branch must remain pinned to the generation commit. After stopping owned model processes and confirming candidate containers have been removed, pass `GITHUB_TOKEN` only to the trusted delivery command:

```sh
node vhq/delivery/run-manager.mjs deliver
```

The dedicated workflow keeps generation and delivery on the same ephemeral runner so the raw checkpoint never needs to be uploaded. It uploads only `generate-result.json` and `deliver-result.json`, which contain explicit status, hashes, counts and GitHub receipt identifiers. Raw SQLite, lease tokens, model transcripts, candidate stdout and private checkpoint paths are excluded. No automatic merge or production deployment occurs.

Component validation:

```sh
node vhq/delivery/bridge.test.mjs
```

A passing component suite proves the tested contract with controlled remote dependencies; it is not evidence that a new live PR was created. A live claim requires the workflow receipt and successful exact-head check on that PR. This workflow does not establish 24-hour host availability or certify all possible software tasks.
