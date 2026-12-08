# Ongoing architectural design platform work

## Objective and authorization

Continue implementation and deployment until the real workflow covers plan/source intake, site, architecture, structure, HVAC, plumbing/fire, electrical, low voltage, interiors, energy/carbon, complete CAD drawings and professional BIM. The user authorized autonomous development, routine fixes, isolated verification, merges and deployment. Missing project data must remain explicit and must not stop unrelated platform development.

## Active work

v0.20.0 was merged in PR #35, but its first mission upload was rejected by Cloudflare because a static reinforcement example called a random ID API during module initialization. The frontend was not uploaded, and both active deployments were independently confirmed unchanged. The fix is being completed on `fix/worker-module-initialization-v020`: a deterministic example identity and actual compiled workerd startup gates for both Workers. Do not reuse the rejected deployment package or presume v0.20 is active. Read actual PR/CI and deployment receipts before resuming. The current confirmed deployed baseline remains v0.19.1, source `f32f436102e7b1f36b9d7018db8441ff152d3077`.

Implemented v0.20 scope and limitations are in `RELEASE_0_20_0.md`. Main integrations: 29 tools, 26 actual public synthetic tasks, 103 CAD sheets, physical straight reinforcement with IFC, explicitly verified units, failed-result retention, annual complete data/report handling and bounded CAD batches. Native batch import and exact browser acceptance belong to the same release.

A separate follow-on branch is implementing source-bound generated-model patches, conflict/ownership checks and actual writeback into the coordinated BIM. Coordinate with that active work instead of duplicating it; its implementation and independent IFC review are not yet a deployed feature.

## Next substantive engineering work

1. Structural wall/slab/shell and foundation analysis: explicit material/mesh/support/load model, independent numerical comparisons and model connectivity; then geotechnical inputs, raft/pile/punching/soil interaction. Preserve analytical-model and BIM identities.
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
