# Half-turn stair stone takeoff: source and drawing revision consistency (2026-12-30)

WP-015/016; REQ-012/023/027/029; SCN-003/004 candidate. Issue #54 claim 8196658754. Base 37a314d267eb0a097d80113976fce30ed439caf1; disjoint from ongoing draft #817. The existing photo-parametric half-turn stair drawing builder already calls this professional takeoff; no new tool, shared contract or registry.

Native Git checkout failed: Could not resolve host github.com. Recovered published workbench artifact 18145406238, ZIP CRC OK, SHA256 d108c0ba2f01f6944909e4ebe8d8541cc76c5d3de6c7cf2d6555cfd33dda7f9f. Old takeoff and all four local transitive dependencies matched exact main blobs: takeoff 20664ac2dac0ded8e0b9d93560573b3addca8653, photo-reconstruction 163923e8739215a03ff82822405875e52ae5209e, photo-drawing-set ab3c316142d3e512de8f81620c7818e6e2c3a6b9, geometry b596d483fc65f4c63e4226a932b5bbe39751e867, earcut e71508d867332e0f6a2ccb9658f71f45f07d161d.

## Actual execution

Run from repository root with Node 22.16.0:

    node --test tests/interiors/stair-stone-source.test.mjs

Before: 0/2 tests passed; both accepted seven invalid models (stale revision, missing or smaller count, duplicate ID, extra tread, wrong unit, altered footprint); missing tread already rejected. After: 2/2 passed, 16/16 invalid models rejected. Code blob 09b3e959122c7ef9a68e92ec1c0c15da3bbc4dc6 (4750 bytes), test blob 48ce785aaeb64586dda46b4acd2726b71d2ceb5d (4570 bytes). Keep failure evidence, not a new acceptance threshold.

Both explicit synthetic inputs have empty evidence arrays and assumed parameter status. Increase treadDepth 20 mm while holding width, counts and landing dimensions fixed. Independently calculate area as ((n1+n2-2)*width*depth+(2*width+centralWallThickness)*landingDepth)/1e6 m2, compare against actual model polygon measurement with 1e-8 m2 tolerance.

| Case | Original depth mm | Width mm | Risers | Landing depth mm | Counted objects | Original m2 | Revised m2 |
|---|---:|---:|---|---:|---:|---:|---:|
| synthetic residential | 260 | 1100 | 9+9 | 1200 | 17 | 7.408 | 7.760 |
| synthetic office | 320 | 1800 | 13+11 | 1800 | 23 | 19.584 | 20.376 |

Actual buildPhotoDrawingSet and exportPhotoDrawingDXF executed before and after, four DXF drawing sets, 24 SVG sheets and four JSON takeoffs written, read and checked, then temporary test outputs deleted. Middle landing takeoff rows and original inputs unchanged; geometry and drawing fingerprints changed. Checks bind generated model snapshots/counts/units, unique complete scoped object inventory, finite horizontal extrusion profiles and per-object measured area to explicit source parameters. The fingerprint is not a cryptographic authenticity proof; equal-area displacement or tampering of every source together is not ruled out. Does not extend scope beyond two flights and middle landing; upper/lower landings, risers, edge detailing, wastage and rates are excluded, not zero. No normative design, full building, budget, real project, target CAD client or sign-off claim. This is a source-consistency improvement in an existing drawing path, not a shared workbench registration.

## Handoff

Test is new under professional-owned tests/interiors. Integration owner must register it in existing root suite if required and run exact complete CI and planning gates. No local full checkout or full plan run. #817 unchanged; neither merged nor deployed by this line. SCN-003/004/006/011 remain open. No private input.
