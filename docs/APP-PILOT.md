# Bounded task application acceptance

The original build started from an empty source at `a0cd334655915b538ca884cdf04e9fa631d58077`. [Run 47031239011](https://github.com/overurdream-collab/AI-Software-Factory/actions/runs/47031239011) produced [PR #33](https://github.com/overurdream-collab/AI-Software-Factory/pull/33). Its original seven-case success did not prove browser reload, bounded requests, or correct unsupported-method handling. The current acceptance contract intentionally rejects that reviewed starting point; a historical green check is not acceptance of this revision.

The qualified profile is one small task-list application in the single allowed file `fixtures/app-pilot/server.mjs`, using Node.js built-ins. It serves HTML and a JSON API on the assigned loopback port. Tasks are intentionally held in memory: browser reload must retain and render the server's list, but server restart persistence is not promised. This profile does not qualify arbitrary multi-file projects, external repositories, paid services, production hosting, or continuous 24-hour operation.

## Independent HTTP acceptance (`task-app-v1`)

F's fixed seven top-level cases include multiple assertions:

1. `GET /health` returns 200 and the process starts on the assigned port.
2. `GET /` serves HTML containing input/button, inline `loadTasks()` wiring that fetches `/api/tasks`, and text rendering. This is wiring inspection; browser execution is a separate gate.
3. A new server's `GET /api/tasks` returns an empty JSON array.
4. Blank, missing, null, numeric, boolean, array and object titles receive 400 without mutation. Malformed body shapes also receive 400.
5. Invalid JSON receives 400. Request bodies exceeding 1024 UTF-8 bytes receive 413 without mutation; the server remains usable.
6. Valid additions return 201 JSON with title and non-null unique ID. Retrieval preserves order and stable data, including titles containing markup.
7. Unknown paths return 404. `PUT` to `/`, `/health`, and `/api/tasks` returns 405 and an `Allow` header advertising valid methods. Rejected methods do not mutate data.

The verifier restores its trusted checks, validates the exact candidate Git tree and patch SHA-256, and requires all seven cases with zero failures, skips or TODOs. It captures application source before executing it in a separate child; F's parent process owns assertions and TAP and never imports candidate code. Candidate stdout cannot supply acceptance. The adversarial regression suite proves that replacing `checks.mjs`, mutating the child's assertion module, or emitting forged TAP does not produce a passing parent verdict.

## Separate real-browser acceptance

`test/app-acceptance.browser.mjs` exports `verifyAppBrowser({origin})` and supports `node test/app-acceptance.browser.mjs --origin http://127.0.0.1:PORT`. It drives actual Chromium through CDP and checks initial server data rendering, button-driven creation, reload without duplicate entries, and markup titles remaining text. A browser-wide deny proxy allows only the dedicated application host and port, including requests from popups and workers. CDP observes network failures without pausing renderer requests or attaching additional debuggers. Service worker access/bypass and downloads are disabled. A new temporary browser profile is removed after each run.

The caller must run the exact accepted artifact in the isolated runtime and bind this gate's result to its base commit, candidate tree and patch hash in trusted durable evidence. A standalone URL result or an unsigned `passed:true` field is not an artifact attestation. The ordinary component test command does not automatically execute this browser gate. Do not count HTTP markup acceptance as actual browser coverage.

After both gates pass, a separately credentialed delivery stage may create a review PR and retest its exact head. Missing credentials or failed generation, independent acceptance, browser acceptance, or head verification must block delivery. No automatic merge is authorized.
