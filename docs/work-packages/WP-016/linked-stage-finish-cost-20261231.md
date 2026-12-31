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
