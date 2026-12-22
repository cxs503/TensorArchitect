# Cross-pair mixed opening finish coordination — 2026-12-23

Issue #54; WP-015/016, REQ-021/023/024/027/028/029, SCN-003/004/008.
Observed main 27f6b3f89ec73327cc5c1f79fe7891ef9f633dea; existing #626 draft base 6a981817d554b4bf5c075faa2f4d9c22df3ea52d, previous head b354fe15882d0a51353ecfcbb8901c1667fcab93. Previous-head CI 51091241232 five required jobs succeeded, publish skipped. Do not transfer that success to the new head. Prior #620 failure remains documented.

## Supported scope and interface

Existing measureAuthoredIndependentRoomPairs(input,options), explicit disjoint rectangular room pairs, full opposite faces of an internal cross-pair host. Input current project SHA256 and revision, pair openingId and rooms, directed wall IDs/side, each host openingId and revealDepthM fields start/end/head/sill via existing revealDetails.depthM (metres), explicit measurement/pricing sources and currency. Cross-pair allocation uses actual world-coordinate patches, one opening receipt per actual host opening. Require full two-sided face deduction and full jamb/head (floor-level door), jamb/head/sill (raised window) strips. Partition wall thickness into selected/unassigned/overlap intervals; reject incomplete or duplicate reveal allocation, not a partial price disguised as complete. No added quantities from the coverage receipt. Existing one-pair-per-level MEP interface and single shared door checks remain. Optional crossPairOpeningCoverage in selected-scope result contains wallId, openingId, edge stats (m²), row room IDs and world vertices (m), coverageComplete. Missing unit rate leaves selectedScopeTotal null, known subtotal retained. No inferred approval or whole-project cost.

## Executed evidence

Restored source/vendor from #626 workbench artifact 17562007937, SHA256 506a508c6867f364f27b08465cca5f8d1cbffb8c945f7a638999750aea9e83b0. Native git DNS failed. Direct source baseline blobs checked against observed main (bridge 7126510ac61e64cea5dcf0984f95a30057639325, multilevel e1d90c8823fa8d43c4bf5e35c7d3d7ed6c142f3d, test 13fdc5e2143aaf8f2273c4d0c53ca922d5471d57, wall-detail 92b116ff93a83b832c1aed9dd904a5205573a659, room-wall budget 6b8d6570df3fc720c12d3efbedaeea94037f667f, combined budget abb58e992e80ac2c9a071aca078a5ff393658818, authoring 5901c60710e8a559b8a87a6f8a39beb547315f39, building edbffbbba8bce6331c88f47537e9c2d96595d794, production-data 897c01de9b8c52ae1487a5c651bc5353044288e7, boundary 4595661de403afcc9fe9f08957efcaa62b1b14b3, orthogonal fixture e4b64fae58118f128e236c832d8e499b8204a421). Partial restored checkout, not complete exact-main run.

Node 22.16.0, same extended suite pre-change 3/5 (two cross-pair opening refusals), post-change 5/5. Other regression commands below 13/13 and 90/90; 108 distinct tests across three post-change invocations. Planning check and render check passed; not local PR file-scope check.
```sh
node --test tests/interiors/authored-multilevel-finish.test.mjs
node --test tests/interiors/authored-room-finish*.test.mjs tests/mep-layout/authored-finish-duct-coordination.test.mjs
node --test tests/interiors/authored-shared-door-finish.test.mjs tests/interiors/authored-joint-combined-room-finish.test.mjs tests/interiors/authored-combined-room-finish.test.mjs
npm run plan:check
npm run plan:render -- --check
```

Two independently sized synthetic four-room BIM layouts at 0° and 37°, room depth 4/5 m, opening host 4 m long and 0.2 m thick. Cross-pair door width 0.8 m, height 2.1 m; window widths 0.7/0.9 m, height 0.9 m, sill 0.8 m. Explicit 0.1 m reveal strip per side, all prices synthetic. Independent formula for added opening cost: -2*(0.8*2.1+w*0.9)*10 - 0.8*0.1*2*(20-10) + 0.2*(2*2.1+0.8+2*0.9+2*w)*30. Both tested width revisions +0.2 m imply -1.20 CNY. Base solid wall scope 7383.20/9031.20; with openings 7384.60/9031.40; widened 7383.40/9030.20; missing reveal rate known subtotal 7360.00/9005.60, complete total null. Door reveal total 1.00 m²; window reveal 0.64/0.72 m², zero uncovered or overlapping area; unchanged other wall rows exact equality. Missing opening details, same-side, incomplete wall coverage, stale revision and gap/overlap (0.05/0.15 m one side head strip versus 0.1 m other side) rejected.

Actual production/test blobs:
- dist/core/interiors/authored-room-finish-bridge.js 976308d8a397ce1485e531d8d6e8ef7005f7278d (20105 B)
- dist/core/interiors/authored-multilevel-finish.js 2ee20b320473b5e32b4393d46ceed8a5dd2f5eb3 (6705 B)
- tests/interiors/authored-multilevel-finish.test.mjs 23d9e38b9731bb16a53689c5fba83c5b963c216a (15673 B)
Existing architectural-design root test imports the regression; no additional shared registration needed.

## Remaining

This is authored BIM measurement, not native DXF cross-opening replay. The existing reviewed-floor-finish-handoff.js still rejects extra cross-pair internal openings at source admission to measurement. Next slice: explicitly dual-reviewed host and opening bindings, full native source replay, source-linked lines, controlled width revision, independent CAD/IFC target client. Existing pair host still single shared door; rectangular rooms, explicit selection, full reveal only, no frame allocation. No new workbench action, whole-building price, formal design, actual-project or signed receiving evidence. No private project data, merge, deployment or global registration.
