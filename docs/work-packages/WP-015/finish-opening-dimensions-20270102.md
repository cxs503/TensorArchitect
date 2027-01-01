# Measured clipped opening dimensions in native wall-elevation DXF — 2027-01-02

WP-015 / REQ-021 / SCN-003, SCN-004; #54 claims 8290790873, 8290823944. Synthetic data only. Fixed main 3995c781c84f076dc7e8abb6ac305853bacd1878. Professional branch only; no merge, deploy or private input.

## Production and scope

Both existing polygon and rectangular reviewed room finish measurement paths now carry explicit finishBandM and localBoundsM (S/Z metres; null when area is zero), derived from actual host opening dimensions and directed reviewed interval. Existing wall-elevation builder emits three editable LINEs plus TEXT per clipped width/height in TA_SYSTEM, DXF mm, with opening ID, schedule row index, local endpoints, exact length, entity ordinal/count and label. Geometry and cost stay measured; no invented frame or materials. The index remains review-only; clipped opening dimensions are not necessarily full opening size, installed dimensions, associative CAD DIMENSIONs, printed layout or construction approval. Source binding and existing receipt checks retained. No shared UI, registration or contract edits.

## Actual verification

Recovered #935 public synthetic CI artifact 18414658128 (run 53156375973), outer SHA256 ab9d038f2f10cb552a2456220c06aad2a65ea4cc9590e4becf241eac7fe30f1a; 10 publish hashes and extracted archive CRCs verified. Native git ls-remote failed DNS. Source archive not exact complete current main; original four changed blobs and existing production DXF writer checked against fixed main. Node 22.16.0, ezdxf 1.4.4.

- Initial two-window replay 0/2: Invalid measured finish band; rectangular cost producer also required bounds (fixed in claimed path). Subsequent extended two-window run reached 200s timeout without subtest result; expanded window dimension assertions not yet confirmed. Do not count that test as passed.
- `npm run plan:check` and `npm run plan:render -- --check` passed on recovered source.
- `node --test tests/cost/room-wall-finish-budget.test.mjs tests/interiors/polygon-room-production.test.mjs tests/interiors/polygon-wall-finish.test.mjs`: 16/16 TAP passes (two polygon production tests are imported twice; not 16 independent engineering scenarios); includes 40 translated/reversed room and 48 two-room analytic cases, office and storage reissue and missing rate cases. Ran before final height-label lane spacing adjustment.
- `node --test --test-name-pattern='actual two-level source DXF' tests/interiors/reviewed-floor-finish-handoff.test.mjs`: final exact changed test/source 1/1, 11.378s. 20 admitted objects, 56 linked rows; two floors, both sides of two shared doors, 4 real editable DXFs, 8 dimensions independently checked (1200/2100 mm) using ezdxf entity measurements and text edit/save/reopen. Tampered opening bounds rejected. Actual IFC roundtrip and stale model/inputs negative checks retained; synthetic selected subtotal 7415.2 CNY, missing 6615.2 known, low 7383.2 known, no whole project total. Test harness first had Python quoting error (fixed with multiline Python). No target graphical client or print evidence.
- Source/test blobs from executed local files: polygon 3ea52a0f1be3c43c49f02ea159aabd1574fa1597, rectangular b2ed20da8131571aa7cb3f55f1450fcfefd38cc0, elevation edd4db94eb8d42207c016927b6b056968875a92a, test 4daca0c5dabf3c139bf3d983206e981927d468bb.

Exact proposed CI, complete two-window revision replay, visual annotation/print/target DWG client checks and integration-owner combined baseline verification required. Real project technical review and formal acceptance remain absent. #935 and #938 unchanged; the new test changes are in the same test file but separate blocks from #938 horizontal dimensions; integration owner must reconcile combined baseline. SCNs remain open.
