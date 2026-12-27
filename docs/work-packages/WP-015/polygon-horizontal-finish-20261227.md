# WP-015 — Polygon authored room horizontal finishes

Claim: #54 comment 8124459978. Base commit: 572aa25f074e647102d49439dced6b4a982948a7. Public synthetic fixtures only. This change is independent of #740 and does not modify its three claimed files.

## Callable production candidate

`measureAuthoredPolygonHorizontalFinishes(project, options)` in `dist/core/interiors/room-horizontal-finishes.js` uses the actual editable authored-room rings or derived active wall boundary. It reuses project normalization, the BIM ring validator, existing pricing and geometry helpers and earcut, rather than an inferred rectangle. Existing strict rectangular API unchanged. Options: independently retained expectedProjectSHA256, expectedRevision, currency, explicit selections with stable spaceId, floor and ceiling offsetM, elevationSource, measurementSource, finishSource, explicit rectangular exclusions (id, x, y, width, depth, source), rate (existing price schema or null), requiredClearHeightM and clearHeightSource. Coordinates and offsets in m, areas m²; exclusion x/y relative to outer-ring minimum in building axes (not a rotated-room local frame). Returns room/level/building IDs, measurement receipt and input digests, triangulated world vertices, model-hole and explicit finish-only deductions separately, knownSubtotal, selectedScopeTotal or null if unpriced. Rejects positive-area room intersection over 1e-8 m², non-planar stair/lift selections, inactive boundary hosts, overlapping/outside exclusions, stale inputs and duplicate selections. Numerical tolerance and limits are in code; no regulatory acceptance is implied.

## Executed independently reproducible synthetic results

Two distinct project uses and scales: an explicit concave office room with a touching neighbor and an independent upper-floor room, and a three-storey storage example with a right-triangle wall-derived net boundary and triangular void. Explicit floor/ceiling exclusion and CNY rates 80/100 per m² are synthetic inputs, not project prices.

| Fixture | Initial outer area m² | Initial floor net m² | Initial ceiling net m² | Selected two-room known total CNY | Revised outer area m² | Revised selected total CNY | Delta CNY | Known subtotal after missing floor rate CNY |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Office | 42 | 39.5 | 40 | 8780 | 47 | 9680 | 900 | 6120 |
| Storage | 34.56 | 33.81 | 33.66 | 7690.8 | 41.69781326887069 | 8975.606388396725 | 1284.806388396726 | 5699.78132688707 |

Independent analytic L area and inward-offset triangle area (inradius formula) agree; signed triangle area, world Z, conserved net surface and separate void deductions checked. Actual applyAuthoringCommands followed by JSON save/reopen, original unchanged, stale digest including same-revision changed source refused, unaffected room quantity/price lines exactly unchanged. Missing rate retains known quantities and refuses total. Contact allowed; positive-area intrusion, concave cutout exclusion, overlapping/edge exclusions, high ceiling, missing source, duplicate selection and demolished host refused. Original rectangle API still rejects the nonrectangular selections.

## Reproduction / execution

- `node --test --test-name-pattern='polygon horizontal finishes' tests/interiors/room-horizontal-finishes.test.mjs`: 2/2 pass.
- `node --test --test-name-pattern='^(?!current model room quantities|horizontal finish conditions).*' tests/interiors/room-horizontal-finishes.test.mjs`: 14/14 pass, including new cases and selected rectangular regression.
- Extended related suite (horizontal, combined, joint combined, oblique isolation, reviewed handoff, cost horizontal material) emitted 93 passing subtests and no not-ok before execution timeout; no final TAP summary, NOT counted as a completed regression.
- `npm run plan:check` and `npm run plan:render -- --check` passed on the reconstructed source; full exact-head CI remains required.
- Reconstruction from earlier CI artifact (cloudflare-assets.zip SHA256 adc1f4bf768c441fe1d6245f20da7e65ced59026fe4bdc7dfcbd83b669a6ddfe). Exact changed-file base blobs compared with GitHub: source e95fa871cd2065953c6c0e6666327a95826778fc, test 1084bff4a6e7ecb22a396adfbbe9eb0cfaf20e19. Tested source blob 5ecd38c87d1aaf7dddd238862dff2458eb575e5c, test 6ea9aa499d4678eec2c51baa22e11ed71c722cb4. Local source is not a complete current-main clone.
- Source/test full bytes 21120/23597, added bytes 9716/7197.

## Integration boundary

Opt-in production function, not registered in shared workbench or claimed to have completed CAD delivery. Existing root tests already reference the horizontal finish suite; integration owner must check exact CI and update workbench, floor-plan drawing adapters to include modelHoles and triangular patches, and material takeoff adapter (not changed here). No arbitrary polygon wall finish, opening side/reveal measurement, slab/soffit support verification, native DWG, IFC client, real project test, formal acceptance, merge or deployment. No private project data.
