# WP-015 — Same-level independent pair diagnostic calculation (2026-12-27)

Refs #54 claim 8122041821. REQ-023, REQ-024; SCN-003, SCN-004. Base 81c8f19dda7b2b0ef8cf545bdc546b86d4f7d6d0. Public synthetic only.

New opt-in measureAuthoredIndependentRoomPairsPartial(input,options) reuses existing pair calculation and partial failure isolation, including source/door preflight, on explicitly selected room pairs with disjoint cross-pair wall-host claims. Same-level pairs may coexist; measuredLevels is unique and only means at least one pair was measured. Any cross-pair host claim is refused in this mode, even if the strict independent mode can reconcile it. Strict APIs and one-pair-per-level diagnostic API remain supported unchanged. For a blocked pair no lines or subtotal are attributed; remaining checks on that pair are not claimed complete. Selected-scope total is null if blocked or unpriced; whole-project budget remains null. No new nonrectangular measurement, workbench registration or approval.

Inputs use existing expectedRevision/expectedProjectSHA256, pairs of room IDs and shared openingId, explicit selections, wall side and reveal allocation, metric source coordinates/height, m², synthetic CNY rates. Two different arrangements, offsets (10,0) and (0,7) m, room depths 4 and 5 m, corner cut 0.3 and 0.6 m. Compare strict complete output before geometry change, independent analytic subtotal, all unchanged rows after block, missing-price deduction, revision refusal, cross-pair shared-host refusal, repair and original model unchanged.

| depth m | valid retained rows | known subtotal CNY | missing-rate subtotal CNY | repaired selected scope CNY |
| --- | ---: | ---: | ---: | ---: |
| 4 | 28 | 3691.60 | 3051.60 | 7415.20 |
| 5 | 28 | 4515.60 | 3715.60 | 9067.20 |

Actual Node v22.16.0. Initial fixture failed because nodes do not accept levelId; corrected fixture only. Before implementation, targeted 0/2 with one selected room pair per level rejection using old diagnostic entry fallback; final test statically imports new export. After implementation 13/13 targeted file pass, 172/172 related ten-file suite pass (including real reconciled cross-pair fixtures refused by diagnostic mode). Local plan:check and plan:render -- --check pass; local check does not prove PR scope or exact CI. No mock.

Reproduce:
- node --test tests/interiors/authored-multilevel-finish.test.mjs
- node --test tests/interiors/authored-multilevel-finish.test.mjs tests/interiors/authored-combined-room-finish.test.mjs tests/interiors/authored-joint-combined-room-finish.test.mjs tests/interiors/authored-room-oblique-isolation.test.mjs tests/interiors/authored-shared-door-finish.test.mjs tests/interiors/authored-room-finish-snapshot.test.mjs tests/interiors/window-finish-revision.test.mjs tests/interiors/room-horizontal-finishes.test.mjs tests/interiors/room-wall-boundary.test.mjs tests/interiors/wall-finish-detail.test.mjs
- npm run plan:check; npm run plan:render -- --check

Source reconstruction: native git DNS failed; downloaded actual CI artifact 17973694117 SHA256 c699f3b2b47ebed42bf409e573b898566b9d4af6979ff8f07a8649817b66a733, inner asset ZIP CRC verified, extracted source and real split vendor. Applied exact #730/#733 deltas; base bridge 66e1585b521e83479e64fef665474e586dba13b2, multilevel f395fb4458af98808de303e0307ad8d1bc9391f0, test c55d14e4c45950f1d06901be0562afc8d7cf6791 match main. Other transitive dependencies not all proven at latest main. Tested multilevel 25cd5b913c2069a3c4989f42a4624c779f0f322d, test 06759b553ab38af84bf7541b896faa333e53a7fc, combined 35434 bytes. Exact current PR CI required. No merge, deployment, private project, CAD client or actual professional signoff. Integration owner may register opt-in interface in existing workbench only after review; blocked geometry and shared-host partial reconciliation remain unsupported.
