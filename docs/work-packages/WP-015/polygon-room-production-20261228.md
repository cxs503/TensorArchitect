# WP-015 — Authored polygon room finish production, 2026-12-28

REQ-023/024; SCN-003/004. #54. Main 572aa25f074e647102d49439dced6b4a982948a7; parent 014515e6df7a53c3bce829736f31da72aca764b3. Synthetic software validation only.

Existing interiors.finishes accepts optional explicit wallFinish alongside horizontalFinish.geometryMode = authored-polygon. It reuses measureAuthoredPolygonRoomWalls and the registered production delivery, requiring equal room ID, model revision, SHA256, currency, and exact finished floor/ceiling offsets in metres. Wall selections identify edge index, host ID and side, skirting height m, reveal depth m and source, rates per m2 with source/date/region. Horizontal material-only price is separate. Existing horizontal-only results are unchanged. Combined selected finish total is null when any rate is missing; no whole-project budget.

Command: node --test tests/interiors/polygon-room-production.test.mjs
Joint command: node --test tests/interiors/room-horizontal-finishes.test.mjs tests/interiors/wall-finish-detail.test.mjs tests/interiors/polygon-room-production.test.mjs

Node v22.16.0. First new tests 0/2: existing runner rejected unknown field wallFinish. After actual implementation 2/2; combined regression 21/21, no mock. Independent analytic areas/perimeters and rate formula, real model edit/save/reopen, actual createProductionDelivery archive extraction and CSV/calculation book/DXF/SVG existence, elevation geometry and dimensions, material subtotal excluded, wrong version/currency/space/elevation and incomplete edges rejected. Selected face total CNY:
- two-level L-shaped office, 27 m2, six outer edges, window width 0.8 to 1.0 m: 8283.20 to 8278.00; missing rate known subtotal 7880.50.
- three-level oblique storage, 50 m2, five outer edges, window width 1.4 to 1.6 m: 13177.545203834181 to 13172.34520383418; missing rate known subtotal 12377.34520383418.
Both deltas -5.20; unchanged horizontal geometry and other wall quantities confirmed. Prices are explicit synthetic inputs.

Outputs: tasks/finish-room/tables/polygon-wall-quantities.csv, polygon-combined-budget.csv, calculation-book.html, execution.json and drawing-index referenced DXF/SVG. Native DWG client, installed fonts/print, wall corners, inner boundary walls, shared opposite sides, installed thickness/penetration and full building not verified. Drawing reveals are retained in 3D patches, not represented as construction details in projected elevation. No private project, merge, deployment or signoff.

Native git DNS failed. Restored historical CI artifact 17994385913 (outer SHA256 05f2e93f0af9cfd4d75019a35c68dff95d5f45fcc144948130fd79ba93972eea), reconstructed five modified professional modules with exact parent blob matches and matched six base modules including production-tools. Local plan:check and plan:render -- --check pass; not full exact-tree CI. New source blob 37659a3b1ceea7e0ab209dd016e2ea7f73c9c4dc, test blob 3ce50e593d9241d8ede20a70cfe1ca9c3c376126. Integration owner must register the new nested test in root tests/architectural-design.test.mjs and expose the explicit selection in existing workbench; no shared edit by #54.
