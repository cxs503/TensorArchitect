# Ongoing architectural design platform work

## Objective and authorization

Continue implementation and deployment until the real workflow covers plan/source intake, site, architecture, structure, HVAC, plumbing/fire, electrical, low voltage, interiors, energy/carbon, complete CAD drawings and professional BIM. The user authorized autonomous development, routine fixes, isolated verification, merges and deployment. Missing project data must remain explicit and must not stop unrelated platform development.

## Active work

v0.22.0 implements the bounded local project continuity slice in WP-002 / WP-003 and sustainable source distribution in WP-009. The same existing building IndexedDB is upgraded additively to v3 for canonical project metadata, source aliases, CAS workspace snapshots and immutable revision history. Six common project areas wrap all 16 existing entries. BIM/building/construction, intake/photo, engineering/production and new Agent goals use explicit project context; unrelated same-name/last-active work is never merged into a selected project. Existing remote permissions and public visitor sessions are unchanged.

Engineering → production migration retains exact original source text, dossier, numeric checks, unsupported fields and unfinished session input, supports preview/idempotency/reversible import, and never restores a former pass as a current engineering conclusion. New source distribution keeps every selected source/license byte across a main ZIP and bounded vendor ZIPs with standard-library strict offline restoration. These are SCN-014 and SCN-015; the broad existing cross-discipline/cloud scenarios and WP-002/003/009 remain in progress.

Current local acceptance and retained failures are under `work-packages/WP-002/`, `work-packages/WP-003/` and `work-packages/WP-009/`. Read `work-packages/WP-002/validation.json` for final current-source commands/results, and `RELEASE_0_22_0.md` for user-facing scope. Exact CI, deployment and read-only live receipts remain required; this implementation checkpoint alone does not claim production has changed.

The first v0.22 PR and push CI runs (`48238670233`, `48238665146`) each passed all 1,558 Node tests but failed overall in the new browser gate. The PR navigation already displayed the correct no-model panel when a redundant global network-idle wait timed out; the push photo test read an empty input before asynchronous IndexedDB restoration finished. Original reports remain under the work-package evidence directories. Corrected acceptance waits for target project/workspace readiness, includes a controlled delayed real snapshot read, and retains failures; see `work-packages/WP-002/ci-validation-corrections.json`. No product behavior or engineering threshold was relaxed. The corrected exact-commit CI and actual deployment still require their own receipts.

The next ready integration is WP-004: derive and maintain engineering tasks from received requirements/conditions while binding their actual project and source revisions. WP-005 then connects object/model changes to the affected calculations, drawings and reviews. Continue remaining WP-002 cloud/Mission identity and WP-003 full legacy/output association explicitly; keep current independent professional tools usable and do not mark these wider packages complete from the local slice.

## Planning checkpoint history


The user's 2026-12-09 direction is to plan around real engineering needs, integrate existing capabilities into that plan, and use explicit priorities to constrain subsequent development. The authoritative plan is now `PLATFORM_MASTER_PLAN.md`; `planning/platform-plan.json` is the single traceability manifest and `planning/IMPLEMENTATION_MAP.md` its generated view. `AGENTS.md`, the PR template and the planning CI gate implement the development contract. Planning inventory baseline: `6ffcc31c35ef07768b667877e1d637bf377262e8` / v0.21.1.

WP-001 covers planning and governance only. Actual unified product workflows remain unverified until their own acceptance scenarios execute. At the planning checkpoint, the next ready implementation was WP-002 (shared project identity/context/shell), followed by WP-003 (lossless association/migration of existing dossier, building/BIM, photo, engineering/production and agent/mission workspaces). Existing numeric checks, original sources, historical outputs and unsupported fields must remain accessible. See the manifest for dependencies, acceptance and evidence; independent professional algorithms can proceed in parallel with an explicit integration path.

WP-001 local validation is recorded in `planning/validation.json`: 14 planning-contract regressions plus 18 existing release/relay regressions passed (32 Node tests total), and all 15 staging-policy Python tests passed. Workflow structural comparison retained all five original jobs and their security/publication steps, adding only the planning dependency to the main verification job. One initial local release-test load failed because dependencies had not yet been installed; the record retains that failure and the successful rerun after locked `npm ci`. This receipt covers local governance validation, not a new engineering experiment, production deployment or receiving-software acceptance. GitHub checks provide the separate exact-commit CI result.

The first PR #39 CI executed all 1,503 Node tests and 14 Worker checks successfully, then rejected the source ZIP at the unchanged 25 MiB static asset limit. Preserve `planning/ci-initial-failure.json`; those runs failed overall. The follow-up packaging correction belongs to WP-001 because the portable source distribution must contain the same planning/development contract. It must preserve existing source, evidence and license bytes, include the new governance files, and pass archive integrity plus the original size gate. `planning/validation.json` remains the initial local snapshot; subsequent correction evidence is recorded separately.

The packaging follow-up uses standard DEFLATE level 9, adds `AGENTS.md` and ten required governance files to the archive contract, and verifies every archived member's actual length/hash. Eight standard-library archive regressions passed. The local pre-release snapshot retained all original members, validated 1,121 source files and measured 25,099,868 bytes; this does not predict the final CI archive after release-generated evidence. See `planning/validation-source-archive.json`. CI now runs the archive regressions and prints the final ZIP size/hash while checking its governance files against the source; the original Cloudflare size limits, access rules and deployment conditions remain in force.

P1 then connects project tasks, model changes, same-baseline delivery, input adapters, review and recoverable execution. The engineering depth items below belong to P2 work packages and retain their substantive acceptance requirements. This ordering does not defer basic aesthetics, scheme comparison, budget or energy decisions; those remain part of the current design process. No production data, billing, bindings or deployment are changed by the planning work.

## Existing engineering and deployment checkpoints

The v0.20 Worker initialization fix was merged in PR #37, source `13f213c194a120efd8578204e4cb938a749111bc`, and exact-source CI run `48127140963` passed. That verified release was deployed on 2026-12-09 at 00:19 UTC, mission service first and frontend second. Read `deployment-v020-20261209.json` and `deployment-v020-readonly-20261209.json` for this historical checkpoint. Subsequent production versions must be read from the live `build-info.json` and their actual deployment receipts, not inferred from the source version.

Implemented v0.20 scope and limitations are in `RELEASE_0_20_0.md`. Main integrations: 29 tools, 26 actual public synthetic tasks, 103 CAD sheets, physical straight reinforcement with IFC, explicitly verified units, failed-result retention, annual complete data/report handling and bounded CAD batches. Native batch import and exact browser acceptance belong to the same release.

v0.21 was merged in PR #36 at main `8341f0fb71e13abec3392763c84c78027b0e36dc`, built by CI `48200376468` with 1,489 passed / 0 failed, and actually deployed on 2026-12-09 at 01:07 UTC. It integrates two CST membrane tools, explicit native opening-free wall mapping, production drawings and independent non-affine/IFC/CAD validation, plus a fixed no-persistence runtime diagnostic. The live production workflow passed all 23 browser acceptance scenarios and 26 auxiliary read-only checks; see `deployment-v021-20261209.json`, `production-live-v021-validation.json` and `deployment-v021-readonly-20261209.json`.

The separate live home-page check correctly observed runtime `503/unconfigured/executed:false`, then failed at 390px with document scrollWidth 833. Preserve `agent-runtime-v021-failed-validation.json`; this was not a successful full home-page acceptance. v0.21.1 addresses the actual navigation layout and expands the live diagnostic check to four viewport widths and CSS-byte verification. Follow `RELEASE_0_21_1.md`; the patch becomes active only after its exact CI package is deployed and the fresh unmodified live check passes.

The real attempt to add `AGENT_MODULE_LOADER` was rejected by Cloudflare with HTTP 403 / 10195: Dynamic Workers requires a Workers Paid plan. No billing change was made. Existing bindings and public access were preserved. Keep this capability unconfigured until the account supports the binding and the real fixed runtime check passes. Do not substitute local workerd evidence or a temporary public executor for production readiness.

Source-bound generated-model patches, conflict/ownership checks and complete writeback into coordinated BIM remain separate work. Check current branches and ongoing changes before starting another implementation.

## Engineering depth backlog (scheduled by the master plan)

1. Extend beyond the current linear in-plane membrane: plate bending, shells, walls with openings and foundation analysis; then geotechnical inputs, raft/pile/punching/soil interaction. Preserve explicit material/mesh/support/load inputs and analytical-model/BIM identities. Do not label the current isolated wall membrane as complete wall design.
2. Complete member design and detailing: axial/biaxial/shear/torsion checks, load-envelope links, rebar anchorage/laps/stirrups/joints and seismic detailing. Do not relabel existing straight bars as a complete reinforcement design.
3. Nonlinear second-order equilibrium, explicit imperfections and project seismic combinations/criteria; effective mass and drift limits require appropriate project sources.
4. HVAC moisture/latent loads, actual weather, plant/system controls, smoke control and full annual model acceptance; plumbing/fire scenario semantics and valves; electrical earth faults, peak withstand and verified device data.
5. Complete architecture/site/MEP/interiors layouts, sections and construction nodes from actual objects, coordinated openings and maintainable system routes; complete schedules and drawing quality checks.
6. Current Chinese code applicability/version/source registry and traceable clause checks linked to actual calculations, followed by professional review and legally required signoff. Merely listing a standard does not mean compliance is implemented.
7. Real source SKP/DWG intake, explicit native-software adapters where needed, editable all-discipline BIM, receiving CAD font/printing acceptance and native RVT/SKP workflows with actual execution evidence.

For each slice: implement, independently validate, integrate, run required gates, publish exact reviewed artifacts, and verify live behavior. Update status from evidence; do not invent a completion percentage.

## Input and evidence handling

The real private scheme text was retrieved and organized in a separate user input package. Do not publish source text, project filenames, Drive IDs, customer geometry or private artifacts into this repository, CI artifacts or website. Real SKP/DWG files were not found in the accessible search at that point; do not assert they do not exist. Raw PDF bytes/pages were not available, so text extraction is not a verified geometric interpretation or binary PDF digest.

Use explicit synthetic fixtures for public automated checks. Preserve failed checks and their resolution. Actual engineering approval and construction readiness remain false until the full relevant scope and project review are satisfied.

## Deployment and verification constraints

Preserve existing Cloudflare service/database/queue/DO/secret bindings, public visitor access, CSP and observability. Inherit bindings strictly; do not reapply DO migrations. Deploy mission service then frontend from the exact verified public package. The release relay remains closed unless explicitly authorized for the precise release; an optional staging skip is not a deployment.

A prior automatic approval review rejected synthetic writes into production cloud-workspace immutable history. Do not retry the same writes via a different tool, CI or agent. Use read-only production browser acceptance; where cloud mutation behavior changes, create an isolated disposable Worker/database and clean up afterward. The earlier isolated cloud acceptance is historical evidence and must not be called a new production write test.

Continue until actual scope is complete. An hourly continuation task may inspect this state; coordinate with any active work and update this document/release receipt after publishing.
