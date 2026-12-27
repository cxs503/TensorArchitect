# Authored diagonal wall side finish — 2026-12-28

WP-015 / REQ-023, REQ-024 / SCN-003, SCN-004. Public synthetic inputs only.
Base main 572aa25f074e647102d49439dced6b4a982948a7; continuation of #744 head 9e506dd07175921a9e87c3e83cdde1f794a69691.
Existing wall-finish-detail.js and test base blobs 92b116ff93a83b832c1aed9dd904a5205573a659 and d8aa2ab099dd194907c56d03d4533ce3e9f4f0db matched recovered CI source. Updated blobs a092e94cd5fee7832cc041099f2f50d477a30daa and a813b4297b314d9d0cc0043d6ad50d8e32165b89.

## Interface
measureAuthoredWallFinishDetail(input, options) snapshots the normalized native authored building input and explicit options, refuses wrong revision or full SHA256, resolves wall ID, effective phase, node frame, current dimensions/type and hosted opening anchor. It reuses measureWallFinishDetail unchanged in the wall's longitudinal frame, transforms actual patches to building/level world XYZ (metres). Options: wallId, side left/right relative to directed wall, expectedRevision, expectedProjectSHA256, bottomM, topM, skirtingHeightM, revealDetails (openingId, four explicit depthM edges, source), measurementSource, currency, rates wall/skirting/reveal (per m2, source/region/date or null). Returns source receipt, patches, quantities, budget, null wholeProjectBudget. No room coverage assertion or installed finish approval. No auto allocation at corners or opposite side.

## Execution and independent check
Node 22.16.0. Artifact 17955424891 from CI 52059088631 (historical main 517a09fb3a6063cb985334c14ee78979479ff81a), outer SHA256 3c7521fa0ae9443699f288aef4a4d905b963459d66f230687b1fd337bc5ab7ac matched; extracted source and vendor archives. Key base blobs for bim-authoring.js 5901c60710e8a559b8a87a6f8a39beb547315f39, building-project.js edbffbbba8bce6331c88f47537e9c2d96595d794, production-data.js 5fba825144c8ab2e2b5d526144270a63a27b27ae matched prior exact #744 head. This is scoped restored-source execution, not exact current complete-tree CI. Native git ls-remote failed DNS.
Commands:
- node --test tests/interiors/wall-finish-detail.test.mjs : 9/9 (7 existing + 2 new).
- node --test tests/interiors/wall-finish-detail.test.mjs tests/interiors/room-wall-boundary.test.mjs tests/interiors/authored-shared-door-finish.test.mjs tests/interiors/authored-room-finish-snapshot.test.mjs : 46/46.
- npm run plan:check ; npm run plan:render -- --check : pass on restored archive; not PR-aware.

Independent office 2 levels: directed (3,4) m, 5 m wall left face; storage 3 levels: (-5,12) m, 13 m wall right face. Finish band 2.8 m; wall thickness .2 m, skirting .1 m, window 1 m tall at sill 1 m, end-anchored offset 1 m, width 1 or 2 m enlarged .4 m, explicit .06 m reveals. Synthetic rates 50/100/200 CNY/m2. Analytic budget 50*(L*2.8-W-L*.1)+100*L*.1+200*.06*(2+2*W). Office 723 -> 712.60 CNY, storage 1857 -> 1846.60 CNY; each delta -10.40. Unknown reveal price known subtotal 655 / 1765 CNY, total null. World-coordinate jamb independently checked with directed unit vector and signed .1 m normal. Every patch cross-product area checked. Actual edit/save JSON/reopen, unchanged unrelated wall quantities and patches, stale version, missing ID, missing reveal, demolished opening rejected; original model unchanged. No mock. Existing tests preserve strict legacy orthogonal interface.

## Remaining and integration
Full finite host only; no room-side visibility/segment clipping, shared face or corner coordination, material layers or workbench production task registration, native DWG, client or real-project verification. The existing polygon horizontal task remains independent. Integration owner to register combined polygon room segmentation/production outputs and run exact full CI. No merge or deployment, no private project data. Historical IFC package recovery not established in this run.
