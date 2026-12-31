# Linked native stage finish and construction cost — 2026-12-31

WP-015/016, REQ-023/029, SCN-003/004/011. #54 claim 8249637943. Fixed main: 66e4cd2ffb397d7d1c73aed298c864b81ad3f793.

Reuse measured authored-polygon finish tasks in the existing paired stage/construction archive. Each selected room record links actual task/result SHA-256, current model SHA-256/revision, floor and host walls; reconcile horizontal and wall quantity rows and subtotal. Do not add construction and finish scope totals. Missing prices retain known subtotal and null selected total. Duplicate room and conservatively shared host scopes suppress aggregate; room results remain individually inspectable. Whole project budget and approval always unset/false. No new pricing engine or shared registration.

Command: `node scripts/project-acceptance/replay-linked-stage-finish-cost.mjs` (Node 22.16.0). Actual scoped replay exit 0. Two independent synthetic models, one-storey rectangular residential, two-storey mixed concave/rectangular office. Model geometry in m; surface quantities m2; explicit synthetic rates CNY/m2. The changed first window width +0.4/+0.5 m; height 1/1.4 m. Independently expected finish cost delta = -50 * width delta * height + 30 * 0.2 * width delta. Window-only construction cost delta = 100 * width delta * height.

| Case | Rooms | Actual quantity rows | Stage members before/after | Construction members before/after | Finish delta CNY | Window delta CNY |
|---|---:|---:|---|---|---:|---:|
| Residential | 2 | 28 | 121/121 | 30/30 | -17.60 | +40 |
| Office | 4 | 68 | 195/195 | 34/34 | -32.00 | +70 |

Existing pair routine generates and receives actual stage archives and checks matching IFC, construction manifest hashes, schedule-to-budget window area. Actual regression checks four unaffected room budgets, original source digest, paired link digest, two stale report refusals, one missing price line and one duplicate-room conflict per building. Missing rates suppress selected total but retain other room results. Shared-host conservative conflict branch, mixed currency, partial coverage and numerical overflow not independently exercised in this replay. No structure or MEP cost integration; no target CAD/BIM client, print, actual project or signoff.

Recovery: native Git DNS failed. Verified successful main run 52926579628 publish artifact 18314604682 SHA-256 51691002fc7e0aa2b80622b993202d9bbac48ab6ecb76c480e35c8c7d0182fb3, all ten publish checksums and inner ZIP CRC passed. Twelve direct production files (design-production, construction-workflow, construction-cost, stage-receipt, production-baseline, project-intake-archive, horizontal-finish-production, polygon-wall-finish, room-horizontal-finishes, production-data, bim-model, building-project) matched fixed main blobs. Three original specialist script blobs matched fixed main before editing. Scoped reconstruction, not full latest source checkout; root CI and registration by integration owner remain required.

Prior #891 merged remotely; exact run 52929175965 plan failed because root reinforcement test registration appeared outside declared specialist scope against older base; verify skipped. Do not weaken plan gate or mark SCNs closed.

## Follow-up — explicit scope blockers and real shared-host replay

Claim #54 comment 8250908184; same fixed main. Original results above are retained. This follow-up adds machine-readable `coverageStatus`, `aggregationBlockers`, and `selectedTotalBlockers` to the paired finish-cost report (no shared schema change). Mixed currencies and shared-host conflicts explicitly prevent summation; partial coverage keeps only a selected subtotal. Comparison now also checks the sorted host-wall IDs per room, so a changed host scope is not presented as a comparable price delta. No new measurement engine, no FX conversion, no inferred prices, no whole-project total.

Actual command: `node scripts/project-acceptance/replay-linked-stage-finish-scope.mjs`, Node 22.16.0, exit 0 before and after production change (new assertions after). Four real authored production runs per independent residential/office geometry, not supplied result objects. Both room profiles rectangular; independent rooms separated by 2 m or adjacent across a 0.2 m shared wall, opposing directed faces. Model length m, quantity m2, explicit synthetic surface rates 40/50/50/20 per m2; all CNY except one room USD in the mixed test. Independently expected room subtotal = 90*width*depth + 50*2*(width+depth)*(height-0.2) + 20*2*(width+depth)*0.1; no openings in this additional fixture.

| Case | Floors/rooms | Measured rows per full run | Each room subtotal | Shared host conflicts | Partial selected subtotal |
|---|---|---:|---:|---:|---:|
| Residential | 1/2 | 28 | 4086 | 1 | 4086 |
| Office | 2/4 | 56 | 9270 | 2 | 27810 |

All mixed-currency aggregates null; all shared-host aggregates null, but individually computed room costs agree with independent formula. Changed host scope is not comparable (delta null), partial selection explicitly lists R0-0 absent, original model digest unchanged. Shared-host coordination is intentionally unresolved even where there are no openings; future safe face/reveal scope reconciliation required. No numerical overflow test in this batch.

Recovery: Git DNS still failed. Main run 52930971841 publish artifact 18316289552 restored; all 10 publish checksums and inner ZIP CRC passed. Nine direct production blobs (production-data, bim-model, building-project, bim-authoring, bim-schema, design-production, polygon-wall-finish, polygon-shared-finish, horizontal-finish-production) matched the prior draft head; original helper blob 92312d247e9cc3f64db37dd7cbd82a322d55303a matched before modification. New local production blob 102d9638631f0598e14c7158a0f0187e88ab12a7, focused replay blob 1825ac982dd9345ea8da53e594ed96bb2cf10052. Not a complete checkout. Full paired archive replay, root test registration and exact CI remain to be verified for this new head. No new client file editing/printing, real-project test, user interface or professional approval.
