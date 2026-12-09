# Ongoing architectural design platform work

## Objective and authorization

Continue implementation and deployment until the real workflow covers plan/source intake, site, architecture, structure, HVAC, plumbing/fire, electrical, low voltage, interiors, energy/carbon, complete CAD drawings and professional BIM. The user authorized autonomous development, routine fixes, isolated verification, merges and deployment. Missing project data must remain explicit and must not stop unrelated platform development.

## Active work

The v0.20 Worker initialization fix was merged in PR #37, source `13f213c194a120efd8578204e4cb938a749111bc`, and exact-source CI run `48127140963` passed. That verified release was deployed on 2026-12-09 at 00:19 UTC, mission service first and frontend second. Read `deployment-v020-20261209.json` and `deployment-v020-readonly-20261209.json` for this historical checkpoint. Subsequent production versions must be read from the live `build-info.json` and their actual deployment receipts, not inferred from the source version.

Implemented v0.20 scope and limitations are in `RELEASE_0_20_0.md`. Main integrations: 29 tools, 26 actual public synthetic tasks, 103 CAD sheets, physical straight reinforcement with IFC, explicitly verified units, failed-result retention, annual complete data/report handling and bounded CAD batches. Native batch import and exact browser acceptance belong to the same release.

v0.21 was merged in PR #36 at main `8341f0fb71e13abec3392763c84c78027b0e36dc`, built by CI `48200376468` with 1,489 passed / 0 failed, and actually deployed on 2026-12-09 at 01:07 UTC. It integrates two CST membrane tools, explicit native opening-free wall mapping, production drawings and independent non-affine/IFC/CAD validation, plus a fixed no-persistence runtime diagnostic. The live production workflow passed all 23 browser acceptance scenarios and 26 auxiliary read-only checks; see `deployment-v021-20261209.json`, `production-live-v021-validation.json` and `deployment-v021-readonly-20261209.json`.

The separate live home-page check correctly observed runtime `503/unconfigured/executed:false`, then failed at 390px with document scrollWidth 833. Preserve `agent-runtime-v021-failed-validation.json`; this was not a successful full home-page acceptance. v0.21.1 addresses the actual navigation layout and expands the live diagnostic check to four viewport widths and CSS-byte verification. Follow `RELEASE_0_21_1.md`; the patch becomes active only after its exact CI package is deployed and the fresh unmodified live check passes.

The real attempt to add `AGENT_MODULE_LOADER` was rejected by Cloudflare with HTTP 403 / 10195: Dynamic Workers requires a Workers Paid plan. No billing change was made. Existing bindings and public access were preserved. Keep this capability unconfigured until the account supports the binding and the real fixed runtime check passes. Do not substitute local workerd evidence or a temporary public executor for production readiness.

Source-bound generated-model patches, conflict/ownership checks and complete writeback into coordinated BIM remain separate work. Check current branches and ongoing changes before starting another implementation.

## Next substantive engineering work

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
