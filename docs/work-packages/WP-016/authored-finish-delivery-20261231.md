# Native authored finish delivery, 2026-12-31

WP-015/016, REQ-006/010/027/029; SCN-003/004/011 remain open. Base b77cedc1aa975fed892e6f5c632ebe572b20ceeb. Claim #54 comment 8243617761.

New opt-in API deliverAuthoredFinishes(input, options) and receiveAuthoredFinishes(input, options, issuedFiles). Input is existing native BIM project and explicit existing authored room-pair options, including exact model SHA/revision, room/door/wall IDs, selections, quantities in metres/m2, explicit sources and currency/rates. Reuse measurement, BIM drawing set, finish drawing links, horizontal, wall and reveal exporters. Outputs 65 files per full fixture revision including schedule JSON/CSV, drawing index, DXF/SVG, measured drawings, room links and receipt; receiver regenerates and compares exact bytes. Unselected rooms reported; whole-project budget null; no approval or CAD-source admission implied. No shared registration changed.

Actual Node v22.16.0 command: node scripts/project-acceptance/replay-authored-finish-delivery.mjs (exit 0).
Residential: 4 rooms, 56 rows, 65 files, window width +0.2 m, budget delta -0.8000000000001819 CNY.
Office: 4 rooms, 56 rows, 65 files, window width +0.4 m, budget delta -1.1199999999989814 CNY.
Independent arithmetic -10*delta+30*wallThickness*delta; lower-floor rows unchanged, selected-room index linked, original model unchanged; stale options, old revision files and modified DXF rejected in both. Subset has 2 selected and 2 unselected rooms, budget remains null. Both synthetic fixtures use explicit synthetic pricing; no new missing-rate or target-client test.

Git native DNS failed. Runtime reconstructed from #879 publish artifact 18300033183, SHA256 e5d7bfb9b4da958e8ced82a8373afb7e08e5d01af37afd99901ff081df16e56f; inner archive SHA256 da5e589e4a235cf4e71525049c2a8ffbcc08b636f5a75d6764886077bbf3475d. Nine core source blobs match fixed main, not full checkout. Source/test Git blobs 2d00eb4187a747c40175ead46cb2661acdaa71e4 / 9a460b4031c3b08fc2a15f185b163edd3efc0ae1 verified after upload. No full root or plan test locally, no workbench registration or native client receipt, no real project/signoff. Owner must integrate existing project/task/version and exact CI before promotion; no merge/deploy by worker.
