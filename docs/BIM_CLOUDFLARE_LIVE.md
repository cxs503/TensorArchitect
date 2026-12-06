# Isolated Cloudflare acceptance

The real Cloudflare acceptance completed successfully on **2026-12-06 UTC**.
The machine-readable evidence is
[`bim-cloudflare-live-validation.json`](bim-cloudflare-live-validation.json).
It records the exact Worker sources, bundle digests, Cloudflare versions and
deployments, D1 and Queue identifiers, HTTP response digests, test outcomes and
resource deletion checks.

This exercise used a disposable Worker, a new D1 database and a new Queue. It
did not read or write the production database, replace the production Worker,
change Cloudflare Access, or change the account's billing plan. Production
browser login and multi-user authorization are separate acceptance scopes.

## What actually ran

| Scope | Observed result |
| --- | --- |
| Test authentication | Missing and invalid tokens returned HTTP 401, including metadata, CDE, BIM and unknown routes. A forged identity header was replaced with the fixed test identity after the token gate. |
| D1 content storage | A real project was saved through the CDE HTTP API, read back, and compared against its complete SHA-256 digest. The status endpoint reported `d1-chunked`, a 4 MiB snapshot limit and an available Queue. |
| Revision concurrency | A stale update returned HTTP 409. Two concurrent updates against revision 2 produced exactly one winner and one conflict; the head became revision 3. |
| History and restore | Revision 1 remained unchanged and could be restored as a new revision 4. Four immutable versions remained available. |
| Issues | An issue was pinned to model revision 1 and an actual native object/IFC GUID. Its second revision persisted; a stale issue update returned HTTP 409. |
| Real Queue execution | The API enqueued a real Cloudflare message. Polling observed `queued → running → completed`; the SQL audit contained all three events. No HTTP endpoint directly executed the job. |
| Calculated result | The production checking kernel found the fixture's one intentional hard clash without truncation. The input SHA matched revision 1. The result digest matched both the returned data and a separate direct D1 query of `cde_jobs.result_sha256`. |
| Workers AI | The configured Llama 3.3 70B model produced an actual typed model update. The production preview kernel accepted it, and local adoption replayed the same production kernel. |
| Adopted geometry | `EQ-LIVE` moved from `x = 2` to `x = 2.25 m`. Its volume remained `1 m³`; the other objects, materials, site and settings remained equal. No new hard clash was introduced. |
| Cloud persistence after AI | The adopted project was saved as cloud revision 5 and read back with matching project data and SHA-256. |
| Cleanup | The Queue consumer, Worker, Queue and database were deleted. Subsequent independent API reads returned HTTP 404 for the Worker, Queue and database. The private temporary token file was removed. |

The final saved project digest was
`60d926d34a0ec49ed877baa40265564c71208f60f3a1eeecf812800bc0a22327`.
The Queue result digest was
`73d6281a6cdd19276e717654bad5c50c38d66a917fe8dbc89f5315c11bdc3e9a`.
The report explicitly records `engineeringApproved: false`.

## Worker versions and isolation

The temporary Worker was
`tensorarchitect-bim-acceptance-20261206-738475` in the connected Cloudflare
account. It used database `8f324017-06d0-4b17-ab34-52d13ef30612` and Queue
`98fa574c99b14b4d981005fe551aceab`. These resources have been removed; their
former URL is evidence of the test location, not a current application URL.

| Phase | Worker version | Actual deployment |
| --- | --- | --- |
| CDE and Queue | `a063d342-eea4-4143-8867-161f82a804ab` | `c8e4caeb-f1fb-4000-a11a-fb9cadf7210b` |
| AI after the final safeguard changes | `c3322cbf-1382-40cf-95ab-6265f835702e` | `e48e4caf-a7b9-4cab-9ece-e0b6937edfaa` |

The upload endpoint's legacy `deployment_id` field corresponds to the Worker
version identifier without hyphens. The report additionally records the actual
deployment identifiers obtained from the deployments API, avoiding ambiguity.

The second bundle digest was
`a0991950e9bfea2860d602580055ab1e51d0ff7c87ae7d121e3ed3caf4a53c24`.
All 41 source files recorded for the final phase matched their on-disk digests
when the acceptance report was finalized. The CDE phase's earlier source
snapshot is retained separately.

## Model identity and the initial runner failure

The Worker configuration and `/api/bim/status` specified
`@cf/meta/llama-3.3-70b-instruct-fp8-fast`. Cloudflare returned
`@cf/meta/llama-3.3-70b-json` in its response's model field. The production
model client deliberately preserves the provider's returned model identifier.

The first orchestration returned HTTP 200, but the acceptance runner incorrectly
required those two names to be identical. That runner assertion failed before
the response body was captured. Its HTTP status, response SHA and failed phase
record remain in the report. The first response was not adopted, and its
provider-attempt count is unknown. The report does not treat it as an accepted
model change.

The runner was corrected to record the configured and reported identifiers
separately and persist the complete provider response before checking its
contents. The second orchestration succeeded with **one provider attempt**, one
typed update, 1,953 input tokens and 103 output tokens reported by the provider.
There were two orchestration HTTP requests in the complete exercise. No
production source change was needed in response to this runner failure.

## Reproducing a new isolated run

The test is intentionally excluded from unattended CI: it creates cloud
resources, executes a paid-provider-capable API and needs an authorized
Cloudflare connection. Local CDE, D1 and AI transaction tests remain the normal
CI gate.

1. Preserve any earlier acceptance report and archive its ignored checkpoint.
   Run `node scripts/build-cloudflare-live.mjs` to create a fresh random resource
   name, the bundled test entry and a 48-byte random token. The token is written
   only to a private temporary directory with a mode-0600 file. The ignored
   checkpoint is under `artifacts/bim-cloudflare-live`; the production build
   directory is not used.
2. Through the authenticated Cloudflare API connection, create a new D1
   database and Queue using that exact generated prefix. Apply
   `drizzle/0001_bim_cde.sql` and `drizzle/0002_bim_d1_blobs.sql` only to the new
   database. Record all returned identifiers and migration outcomes in the
   checkpoint. Do not substitute the production database.
3. Upload `worker.js` with D1 binding `DB`, Queue binding `BIM_JOBS`, AI binding
   `AI`, and the model/configuration bindings used by the harness. Bind
   `ACCEPTANCE_TOKEN_SHA256` to the token digest, never the token itself.
   `ACCEPTANCE_RUN_ID` and `ACCEPTANCE_QUEUE_NAME` must match the new resources.
   Enable its workers.dev route and create its actual push consumer. Record
   bundle/source digests and the returned upload metadata before running tests.
4. Run `node scripts/validate-cloudflare-live.mjs cde`. It talks to the Worker
   through HTTPS and waits for the actual Queue consumer. A job merely accepted
   into a queue does not pass the test.
5. Freeze the production AI modules. If a rebuild is needed,
   `node scripts/build-cloudflare-live.mjs --refresh` retains the existing
   resource identifiers and token. Upload the fresh bundle and append its exact
   source/version evidence to the checkpoint before the AI phase.
6. Run `node scripts/validate-cloudflare-live.mjs ai`. A captured successful
   response can be replayed through local assertions without another provider
   request, provided its source project and deployed bundle digests still match.
   The runner refuses more than three orchestration requests or repeating a
   passed phase. The service itself allows at most three provider attempts per
   orchestration.
7. Obtain the actual versions/deployments from the Cloudflare API and compare
   the Queue result digest to the corresponding D1 job row. Delete only the
   consumer and resources created for this run, verify their absence, remove
   the private token, and record cleanup evidence. A passing test with pending
   cleanup remains `passed-pending-cleanup`, not final `passed`.

`scripts/cloudflare-live-harness.mjs` imports the production Site Worker, model
gateway and Queue consumer. Every HTTP path first checks the temporary token;
only then does it set the fixed test identity. It is an acceptance entry and
must never replace the production authentication entry.

## Limits of this evidence

This acceptance covers a deliberately small three-object project, one Queue
message, one accepted AI geometry adjustment and the exercised revision/issue
flows. It does not establish large-model throughput, maximum D1 capacity,
multi-user cloud RBAC, production Access login, third-party model editing,
statutory engineering approval or R2 operation. The independent local tests
cover additional corruption, quota, partial-upload, cross-tenant and geometry
cases; their reports remain separate and are not relabeled as cloud tests.
