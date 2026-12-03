# Application generation acceptance pilot

This bounded pilot starts with a deliberately empty application source. The factory queues one fixed task and a local model writes the single allowed Node.js module. The application serves an HTML task list and a JSON API; it is intentionally in-memory. No external repository, credentials, paid model, automatic merge or production deployment is authorized.

The dedicated workflow on `dot/app-factory-pilot` separates generation from GitHub delivery. The generation job has read-only repository permissions and evaluates candidate code in the existing bounded Docker runner with no external network. A fixed acceptance harness makes HTTP requests to the candidate subprocess and checks UI markup and initial-load wiring, creation, retrieval, malformed and oversized requests, and missing routes. The verifier restores its own checks, validates exact tree and patch hashes, and requires all seven TAP cases to pass. This is HTTP/UI markup acceptance, not browser interaction coverage or a production security audit.

After acceptance a separate job opens one review PR, retests the exact PR head, publishes the head-specific check, and replays delivery to verify that it returns the same PR. The run and checkpoint distinguish actual model output from local controls. A green component suite alone does not certify this gate.

This demonstrates one fixed, bounded application from an empty source in a disposable fixture if and only if the actual generation and delivery jobs succeed. It does not certify arbitrary multi-file app builds or continuous hosted operation.
