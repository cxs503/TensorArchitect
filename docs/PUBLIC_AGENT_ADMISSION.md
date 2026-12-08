# Public Agent admission and unavailable execution backends

The public Cloudflare entry checks a new durable Agent operation before reserving
public compute or storage. It obtains readiness from the authenticated mission
backend, using the existing service binding or configured HTTPS gateway. Browser
fields, query parameters, cookies, authorization headers and frontend loader
bindings cannot declare an execution backend ready.

This check describes configured prerequisites. It does not execute a model or
module, validate a proposed design, or attest that a later execution succeeded.

## Backend operation contract

`GET /api/agent/status` retains `apiVersion: 1`, the existing overall `configured`
field and the existing `capabilities` support flags. Its additive `operations`
object gives each operation its own `{ configured, reasons }` record:

| Operation | Public POST route | Required backend configuration |
| --- | --- | --- |
| `createGoal` | `/api/agent/tasks` | Planning model, module runtime, task storage, task coordinator |
| `submitModule` | `/api/agent/modules` | Module runtime, task storage, task coordinator |
| `runModule` | `/api/agent/modules/:id/run` | Module runtime, task storage, task coordinator |
| `continueTask` | `/api/agent/tasks/:id/continue` | Planning model, module runtime, task storage, task coordinator |
| `executeBuiltinTool` | `/api/agent/tools/:id` for a builtin tool | No planning model, module runtime, task storage or task coordinator |

The last row describes builtin execution inside the ordinary Worker. Public
authentication and the public quota database are still required by the outer
public entry. External-adapter tools continue to report their actual
`requires-executor` result; this flag does not connect those executors.

Storage readiness requires callable `MISSION_DB.prepare` and `MISSION_DB.batch`.
Coordinator readiness requires callable `AGENT_COORDINATOR.getByName`. Native
module readiness uses the existing `AGENT_MODULE_LOADER.load` or `.get` contract.
The planning model uses `modelConfiguration` and is needed only for new goals and
continuation. Supplied modules and direct module reuse can be admitted when the
planning model is unconfigured and the other prerequisites exist.

For example, a model-free backend with the execution prerequisites configured
reports overall `configured: false`, but distinguishes these operations:

```json
{
  "apiVersion": 1,
  "configured": false,
  "operations": {
    "createGoal": {
      "configured": false,
      "reasons": ["任务规划模型尚未连接。"]
    },
    "submitModule": {"configured": true, "reasons": []},
    "runModule": {"configured": true, "reasons": []},
    "continueTask": {
      "configured": false,
      "reasons": ["任务规划模型尚未连接。"]
    },
    "executeBuiltinTool": {"configured": true, "reasons": []}
  }
}
```

`capabilities.goalTasks` and `capabilities.moduleReuse` remain support flags for
compatibility. Admission decisions use the corresponding `operations` record.
The requested operation is selected from the canonical server route, never from
a browser-supplied operation name.

## Admission order and trusted boundaries

1. The outer public cookie gate validates the same-origin request and replaces
   browser-supplied identity with the signed visitor identity.
2. The budget layer bounds and parses the durable request and derives the
   existing HMAC admission identity from visitor, canonical route and idempotency
   key. The body hash binds the same key to the same canonical JSON content.
3. A matching, already paid admission is allowed through without another
   readiness check or reservation. A different body with the same admission key
   receives `409 PUBLIC_IDEMPOTENCY_CONFLICT`. A different visitor or route has a
   different admission identity.
4. A new admission queries the backend's `/api/agent/status` through the same
   trusted proxy used for task operations. It uses the dedicated public service
   credential and the owner scope derived from the authenticated visitor. Browser
   credentials and owner headers are not forwarded. The preflight GET has a
   five-second maximum deadline in the production Cloudflare entry, uses no
   cross-request readiness cache, and rejects redirects and invalid responses.
5. An explicitly unconfigured operation returns `503
   agent_operation_unconfigured`. Missing, malformed, contradictory or unknown
   operation readiness returns `503 agent_operation_status_unavailable`. Neither
   path writes a quota counter, reservation nonce or stable admission record, and
   neither forwards a mutating request to the backend.
6. Only a ready new request reaches the existing atomic D1 reservation batch.
   The transaction still arbitrates concurrent visitor/IP/global limits and
   competing idempotency keys. A denial inserts no stable admission or partial
   counters. Only an admitted request proceeds to the task proxy.

The readiness record must contain an actual boolean and a bounded array of
nonempty reason strings. A ready record must have no reasons; an unready record
must have at least one. The frontend does not infer readiness from an older
backend's overall `configured`, a legacy capability support flag, or the
runtime's type name.

Builtin tool POSTs bypass this execution preflight and keep their ordinary
per-call compute charge. They cannot gain free replay by adding an
idempotency-looking field. GET/HEAD reads and existing artifact downloads retain
their existing no-compute behavior.

## Idempotency, unknown outcomes and the configuration race

Preflight and execution are separate requests. **This is not an atomic
distributed transaction.** The backend can become unavailable, or a deployment
can replace its configuration, after a ready GET and before the task POST.
In that race the public reservation can already exist even when the backend
subsequently returns a runtime error. A positive preflight is not a promise that
the following write will complete.

The frontend never deletes or refunds a paid admission based on a POST timeout,
transport failure, generic 503 response or later unavailable status. A task may
already have been saved or dispatched while the response was lost. Retaining
the reservation and stable owner/body binding prevents such uncertainty from
becoming a new uncharged execution attempt. Retry the same key and content, and
read the existing task where available; a changed key is a separately budgeted
operation.

An already paid replay bypasses readiness only at the public budget boundary.
The backend still performs its normal authentication, ownership, schema,
idempotency and task-state checks. This permits an already accepted continuation
to return its existing result while execution is unavailable. It does not
bypass the backend's runtime guard to start a new task. Existing task admission
and runner logic remain responsible for avoiding duplicate execution and
preserving unknown model/module outcomes.

## Rollout order

Deploy the backend status contract **before** deploying the frontend that
requires it:

1. Publish the mission backend with the additive `operations` object. Confirm
   the authenticated status response for the intended backend revision. This
   read does not create a task or consume public compute.
2. Publish the Cloudflare frontend containing the operation preflight and public
   budget hook. Keep the public/private service credentials and owner-scope
   boundaries unchanged.
3. Validate the same visitor session. An unconfigured operation must return a
   controlled 503 before reservation; a builtin tool must remain callable under
   the normal public budget.

If the new frontend reaches an older backend without `operations`, new durable
operations fail closed without reserving quota. Existing reads, builtin tools
and paid replay handling keep their respective paths. A backend rollback should
therefore be coordinated with frontend compatibility; absence of the new fields
must never be treated as permission to spend and dispatch.

No database migration is required. The implementation reuses the existing
public quota, reservation and durable-admission tables.

## Local regression evidence

Run the focused suite from the repository root:

```sh
node --test tests/agent-readiness.test.mjs tests/public-visitor-budget.test.mjs tests/agent-proxy.test.mjs tests/public-mission-worker.test.mjs tests/public-cloudflare-worker.test.mjs tests/mission-proxy.test.mjs tests/cloudflare-worker.test.mjs
```

The integration tests bundle the actual mission Worker entry and run its API
service, authentication, owner scoping and task store against the real SQLite
D1 test adapter. They do not claim deployed Cloudflare D1 or dynamic module
execution. Coordinator fixtures record scheduling only. Coverage includes:

- Each missing execution prerequisite, model-free module admission, malformed or
  absent operation records, and independent actual builtin execution.
- Zero quota/admission writes on known-unready preflight; retries after restoration.
- Owner-bound continuation replay, changed-body conflicts and concurrent quota
  arbitration in actual SQL transactions.
- A real task commit followed by a lost proxy response, retaining the same task
  and charge on retry; no refund after a ready-preflight/configuration-change race.
- Existing private/public identity, asset, project, CDE, mission proxy and
  credential-forwarding boundaries.
