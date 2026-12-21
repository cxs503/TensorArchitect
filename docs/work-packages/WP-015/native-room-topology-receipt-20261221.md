# Native room topology receipt — 2026-12-21

WP-015 / REQ-024 / SCN-008; #54. Fixed baseline b2795ccee5cbfdecb0ec620a0a163cafc5ffc4da. Production blob 0f3b3656540bfa6419ff878065774354ba7ceba2.

The existing native lineage consumer compared scalar net area and equal rings across revisions, but did not independently reject impossible topology. Actual fixed production functions were executed in isolated V8 (imports/exports stripped only; no dependencies invoked for these synchronous geometry functions). All examples are independent synthetic metre-coordinate rings. Both old and proposed versions received identical geometry with reversed ring/hole order on the second revision and the same declared 24 m² net area.

| Case | Before | After |
| --- | --- | --- |
| simple | accepted | accepted |
| disjoint | accepted | accepted |
| collinear | accepted | accepted |
| crossed | accepted | rejected |
| outside | accepted | rejected |
| touch | accepted | rejected |
| overlap | accepted | rejected |
| hole-touch | accepted | rejected |
| nested | accepted | rejected |

Separate direct production paired-metering call using two identical crossed rings: equivalent-candidate → missing-or-conflicting. Analytic crossing and containment references are explicit in the regression fixtures. The proposed consumer rejects nonadjacent segment contact/intersection, adjacent backtracking, holes outside/touching the outer boundary and touching/intersecting/nested holes. Uses existing 1e-8 m geometric tolerance, not text area fitting. Valid reversed, reordered and subdivided rings remain accepted. The authored BIM and finish calculation are not changed. Scope: native explicit planar receipts only; upstream source replay still required; legacy scalar-only inputs unchanged, no engineering approval.

Run `node --test tests/interiors/window-finish-revision.test.mjs` plus existing native replay and planning CI. The full public end-to-end Node test is added but not run in this environment (Git DNS failed; isolated direct functions only). No private data, shared interface modification, merge or deployment.
