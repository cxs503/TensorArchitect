# TensorArchitect development contract

## Start from the engineering project

Read `docs/PLATFORM_MASTER_PLAN.md`, `docs/planning/platform-plan.json` and `docs/DEVELOPMENT_STATE.md` before choosing work. User instructions and existing session authorization take precedence. This file organizes development; it does not grant permissions or change approval, access, publication or billing controls.

The product serves a continuous engineering project: source intake, design/BIM, professional analysis, coordination, drawings, review, delivery and changes. Preserve and reuse existing validated engines. A new page, calculator or tool registration alone is not project integration.

## Select and trace work

1. Inspect current main, open branches/PRs and active work to avoid duplicate implementation. Use the fixed baseline and current code to distinguish implemented subsets from missing work; old release prose may be stale.
2. Bind every change to one or more stable `WP-xxx`, `REQ-xxx` and `SCN-xxx` identifiers. Pick the highest-priority ready work relevant to the actual commission. Dependency interfaces may be implemented first, and independent professional work can proceed in parallel with explicit integration tasks.
3. Record any new requirement or scope in the existing manifest before expanding implementation. Keep capability applicability, integration and execution evidence separate. Update the generated map with `npm run plan:render`.
4. Use the PR template. The planning check verifies declarations and changed-file scopes. It does not replace engineering review, existing CI or real deployment/receiving evidence.

## Keep one project continuous

- Every UI, API and tool handoff preserves project identity, model/source revision, object references and task/output relationships. Existing building/BIM contracts and production dependencies are foundations to reuse.
- New tools belong inside the defined project areas. Register any new root HTML entry with its project purpose, area, migration and acceptance scenario. Do not add another disconnected project/workspace store as a convenience.
- Migration must preserve original files, dossier, numeric checks, parameter sources, photo evidence, history and unsupported-field reports. Preview and validate migration before retiring legacy entry points; retain a recovery path.
- Changes invalidate affected calculations, drawings and reviews. Late results cannot overwrite newer inputs. Deliveries bind immutable source/model/task/tool/file versions.
- Missing information blocks only tasks that need it. Preserve explicit provisional inputs and keep independent development, design and draft outputs moving.

## One product, parallel development

- The six project areas and platform asset/diagnostic entries are the only global navigation. A specialized editor is a view or tool inside this product, not a new product homepage, brand, nested shell, project picker or independent project system. Preserve editor commands and legacy deep links until their replacements pass actual browser and data-continuity tests.
- Separate parallel workers by work package and owned paths. Before changing code, claim a narrowly scoped GitHub issue with the exact base SHA, branch, owner, acceptance and shared-interface dependencies. Do not duplicate an active claim or write outside its scope. Independent worker PRs may proceed concurrently; only the integration owner changes shared project/task/artifact contracts, the common shell, global catalogs, release policy or main, and merges/publishes after exact-source CI. Workers hand off runnable tests and evidence in their work-package directories; the integration owner updates DEVELOPMENT_STATE.md. Private inputs stay private; synthetic examples never constitute actual project approval.

## Engineering evidence and real capability

- Record methods, units, boundary conditions, supported geometry, independent reference and acceptance criteria before claiming a new supported range. Reuse the existing numerical, geometry, exchange and release checks.
- Code present, tool discoverable, tests executed, runtime deployed and actual professional acceptance are distinct facts. Do not claim all are complete from one of them.
- Private project inputs remain in authorized private storage; public fixtures must be synthetic or explicitly publishable. Preserve current public visitor access and isolation. Existing automatic review rejections and deployment restrictions in `DEVELOPMENT_STATE.md` remain applicable.
- Treat fixed-baseline historical execution reports as read-only references. Put new work-package evidence in its `docs/work-packages/WP-xxx/` directory or a registered new version/date path. Corrections must retain the original record and explain the erratum.
- Do not lower an existing threshold, discard a failed record, fabricate results or label reference drawings/straight bars/local analyses as a complete engineering design.

## Required verification and handoff

Run `npm run plan:check`, `npm run plan:render -- --check`, and relevant regressions. Run `node --test tests/platform-plan.test.mjs` when changing the planning gate. Existing CI must pass for the exact proposed source before merging or publishing under the session's authorization.

Update `DEVELOPMENT_STATE.md` with the concrete completed scope, actual commands/results, remaining work and next ready package. A package/scenario becomes `verified` only with actual evidence for its declared acceptance; retain unexecuted integrated scenarios as `planned`. Do not inflate a total completion percentage.
