# Declared service witness world location (2026-12-26)

WP-018; REQ-021/024; SCN-003/004. Issue #54 claim 8083126155. Fixed base f7bcdf0fe6b70fe7fe5c61c1066a2a78bffeb0b5. Nonoverlapping companion to draft #649 (no modifications to its three paths).

## Production gap and correction
The existing authored finish/duct receiver emits local segment endpoints and local zone limits. Room frame and origin are present at room level, but the terminal revision receipt in #649 retains the check records without that surrounding frame. A consumer of a check cannot directly locate its route or transform its local zone. The existing receiver now adds worldStartM, worldEndM and roomFrame (u/v unit directions in world XY; originWorldM in metres) to each real checked record. The existing calculation uses those same world endpoints for its local projection. No change to checked geometry, clearance decisions, quantities, rates, approvals, shared registries or workbench. World coordinates are model coordinates, not a geographic coordinate reference system; no unregistered client action claimed.

## Independent calculation actually executed
Python 3: direct rigid transform and inverse, two independently declared synthetic orientations. A: origin (12,-8,0) m, 30 degrees, local endpoints (0.5,2,3.05) and (3.5,2,3.05) m; world endpoints (11.433012701892,-6.017949192431,3.05) and (14.031088913246,-4.517949192431,3.05), maximum inverse error 8.88e-16 m. B: origin (-6,21,4.2) m, -40 degrees, local endpoints (1,1.25,2.9) and (4.4,1.25,2.9); world endpoints (-4.430471044773,21.314767944212,7.1) and (-1.825919938168,19.129290071278,7.1), maximum inverse error 1.33e-15 m. Both lengths invariant to <1e-12 m. Independent arithmetic only, not execution of repository receiver.

## Native regression (added, not locally executed)
Existing public synthetic authored two-floor receiver fixture; two isolated building translations (7.25,-11.5) and (-3.5,8.125) m; compare all check endpoints against source element geometry plus building translation/level elevation, restore from reported local coordinates and frame, check unchanged local geometry, status, quantities/known subtotal, immutable inputs, stale revision rejection and no approval. Existing fixture is one synthetic family, not two independent building-use models. Actual target workbench consuming fields and independent CAD/BIM client tests remain outstanding. Local native git ls-remote failed Could not resolve host github.com. Require exact CI and integration consumer/output-size review before merge.

Reproduce from root: node --test tests/mep-layout/authored-finish-duct-coordination.test.mjs; node --test tests/mep-layout/authored-ceiling-terminal.test.mjs (companion #649); npm run plan:check; npm run plan:render -- --check.

No private input, actual project, signing, merge or deployment.
