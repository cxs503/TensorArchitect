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


## 2026-12-21 CI erratum (retain original record)

PR run 50776901556, verify job 156695081967 step 26 failed at `tests/interiors/window-finish-revision.test.mjs:451` with `SyntaxError: Unexpected token ']'`. Four other required jobs succeeded; publish skipped. Root cause: one extra closing bracket in the nested-hole tuple, not a numerical failure. Corrected in f3793535de941baf3e3a61eafb0133ac506b4c4f; no production code or test expectation changed. Exact old/new test bodies parsed in isolated V8 after stripping static imports: old rejects, new parses. Actual `nativeProfileLineage` and its production helper definitions from blob c03bb9f39bcf33a3a0b05b275bdea96255c78514 executed with the nine cases directly extracted from corrected test: 3 valid accepted, 6 invalid rejected, all as specified. Not a full Node test or native replay. Native Git lookup failed DNS (exit 128). Main observed at 33fb00a553f5c9970e1d4a3f1047445bd3ae8df4, one disjoint HVAC commit beyond original base. Require fresh exact-source full CI; no merge/deploy or private engineering acceptance.


## 2026-12-21 independent paired-polygon difference follow-up

Integration #54 comment 7911401173; existing #577 head before this change 151bdc137685823e9ad39a04d21c9ed6f6e2200c; main 33fb00a553f5c9970e1d4a3f1047445bd3ae8df4. Previous CI 50796377177 queued at inspection; no full CI claim. Existing consumer accepted scalar-conserved false overlap. New consumer independently integrates the intersection width between vertex/crossing x events of already validated simple rings, compares common/exclusive/symmetric area at the existing 1e-8 m² tolerance, retains signed return-minus-inner area in `recomputedDifference`. No changes to source CAD, geometry selection, existing tolerance, native producer, finish algorithm or approval gates. Non-finite/indeterminate geometry fails closed; no repair. Distinct area path requires the verified difference, still candidate-only. Only planar simple rings in metres already supported by profileMatch, not holes in metering polygons, no new supported CAD type. Independent analytic controls (actual production helper before/after in isolated V8):

- equivalent: common 24 m², receipt 24 m²; equivalent-candidate -> equivalent-candidate.
- shift: common 23.4 m², receipt 23.4 m²; distinct-unresolved -> distinct-unresolved.
- disjoint: common 0 m², receipt 0 m²; distinct-unresolved -> distinct-unresolved.
- touch: common 0 m², receipt 0 m²; distinct-unresolved -> distinct-unresolved.
- containment: common 4 m², receipt 4 m²; distinct-unresolved -> distinct-unresolved.
- concave: common 1.75 m², receipt 1.75 m²; distinct-unresolved -> distinct-unresolved.
- crossing-slopes: common 14 m², receipt 14 m²; distinct-unresolved -> distinct-unresolved.
- triangle: common 4.5 m², receipt 4.5 m²; distinct-unresolved -> distinct-unresolved.
- false-overlap-conserved: common 23.4 m², receipt 22 m²; distinct-unresolved -> missing-or-conflicting.
- false-disjoint-conserved: common 0 m², receipt 5 m²; distinct-unresolved -> missing-or-conflicting.
- false-contained-conserved: common 4 m², receipt 3 m²; distinct-unresolved -> missing-or-conflicting.

11/11 analytic controls matched; three scalar-conserved false receipts changed from distinct-unresolved to missing-or-conflicting. New end-to-end regression added (four equal-area cases plus one unequal-area false receipt); whole test body parsed after static imports stripped, not executed in full Node. Run node --test tests/interiors/window-finish-revision.test.mjs and exact-base native/plan CI; native Git DNS exit 128. No actual project or professional approval. 

## 2026-12-21 follow-up: coordinate tolerance is not area tolerance

Exact parent 94fed5b833bcdd1fb4ed74bb76cd56005fb31ef8; main 33fb00a553f5c9970e1d4a3f1047445bd3ae8df4. The previous shortcut replaced independently calculated overlap by the declared gross area whenever coordinate-wise profile matching passed. With independently generated 6 x 4 m and 100 x 2 m rectangles translated by 5e-9 m, it accepted a false zero difference and rejected an honest nonzero difference. Analytic symmetric differences are 6e-8 and 1e-6 m² respectively, above the unchanged 1e-8 m² numerical tolerance. This is a numerical boundary test, not a claim that nanometre CAD detail is physically meaningful.

Always replay overlap, even for coordinate-close rings; allow equivalence only when independently recomputed symmetric area also meets the existing tolerance. Executed old and modified production helpers directly in isolated V8 (only imports and export syntax removed; no fake geometry functions). Ten of ten controls met expectations: exact, reversed, collinear, thin actual/false, long thin actual/false, normal offset, disjoint, within-area-tolerance. Observed symmetric differences 5.99999978589949e-8 and 9.999999974752427e-7 m². False-zero changed from equivalent-candidate to missing-or-conflicting; honest offset from missing-or-conflicting to distinct-unresolved. Candidate quantities remain subject to the same budget gates. Added full compare/budget negative and positive regression; full Node/native/plan CI not locally executed. Reproduce: `node --test tests/interiors/window-finish-revision.test.mjs`. No private inputs or shared changes.
