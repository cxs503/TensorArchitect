# Native exterior window revision replay — 2026-12-27

WP-016 / REQ-028 / SCN-003, SCN-004; #54. Inspected base 9408b25a2468509268de2c4d2d27d0c28dfbf482. No shared registration or algorithm change; #710 separately owns the root door-replay registration.

## Execution and provenance

Actual Node 22.16.0, recovered publish artifact 17951601343 of earlier successful main e0c01fde8ca3fa4a6da1d83cce9fecfe066de665. Outer ZIP SHA256 581afcb77e17f76f243d1bb6c9495e466dd60f30d0a3b656f91c9fd31f069c60; outer/inner CRC and 10/10 publish checksums passed. Nine direct/measurement module Git blobs compared against inspected main and matched: bim-model 9e9c4b343eab5e0cc828c7b304ded2ea504ccdfd, bim-authoring 5901c60710e8a559b8a87a6f8a39beb547315f39, building-project edbffbbba8bce6331c88f47537e9c2d96595d794, production-data 5fba825144c8ab2e2b5d526144270a63a27b27ae, authored-room-finish-bridge 976308d8a397ce1485e531d8d6e8ef7005f7278d, bim-authoring-commands 1c4b46c2a7cee33a520475056ac0724f9239a1fc, bim-exchange c8fe8a8d0dc4f9582c498ed279ddaf9b70c4fb91, combined-room-finish-budget abb58e992e80ac2c9a071aca078a5ff393658818, room-wall-finish-budget 6b8d6570df3fc720c12d3efbedaeea94037f667f. Not a complete dependency or exact main runtime verification. Git native DNS unavailable. Local executed script blob b5d30748e63f6c23b92f658cca04e4106974240b (5208 bytes), read back exact.

Run from repo root, with a nonexistent output directory:
```sh
node scripts/project-acceptance/replay-native-window-edit.mjs dist /tmp/ta-window-edit-new
```
No real project. Explicit synthetic cases: selected room in one-floor office (4 x 5 m) and three-floor storage (6 x 4 m, upper floor). Both use 0.2 m wall, 0.8 m sill, 0.1 m reveal depths, 2.5 m ceiling, synthetic CNY/m2 rates wall 10, reveal 30, skirting 20, floor 40, ceiling 50. Windows respectively height 1.2/1.5 m, width 1.0→1.3/1.4→1.8 m. Each original and revised project exports and reopens using the controlled native IFC reader with equal project digest; authoring command preserves original digest. All dimensions in m, areas in m², prices in synthetic CNY only.

| Case | Revision | Floor before/after m² | Opening increase m² | Wall area change m² | Reveal change m² | Known subtotal delta CNY | Missing floor rate known subtotal |
|---|---|---:|---:|---:|---:|---:|---:|
| Office | 1→2 | 20/20 | 0.36 | -0.36 | 0.06 | -1.80 | 1467.40 |
| Storage | 1→2 | 24/24 | 0.60 | -0.60 | 0.08 | -3.60 | 1712.80 |

Independent checks: wall area decreases H*dW, head+sill reveal increases 0.2*dW, price delta (-10*H+30*0.2)*dW. Ceiling/skirting and floor unchanged. All assertions passed at 1e-8 absolute tolerance, four IFC round trips, two stale original option sets rejected, two missing-price cases retain known subtotal with null selected total; second invocation with existing output directory refused EEXIST before any writes. No formal approval.

## Actual generated files

Each name has before/after IFC, before/after budget JSON and missing-price JSON; actual run produced 10 files. Recorded SHA256 (not a claim that all future executions generate identical bytes):
- office-before.ifc e2836c858b6b6310b59edcbc7840ed716d879e862421f11eb7d3ccd3d6d15f52
- office-after.ifc 4dec4fe2da1a56b7564a7d8f78b0b222c066ee9fd1aaab87c12686f4ab7c05a3
- office-before-budget.json c701111381357c6a8cf0a1ba2530b46f73bbc2435c5e03a392689bddaa250475
- office-after-budget.json f4f39bc774d8a92197b8b525a9c4d8efae2ae5d1e25c7b6f80d5c7e41b13086a
- office-missing-price.json 18e095a3f2c1f573e639f539056b446e713c9aada98163215e50e2f982abccb4
- storage-before.ifc b918578d76ee8ade6efa27c2b3e69bdc468aef7ea655bb0b7cbf0e123813e379
- storage-after.ifc ab4bb0b203efeba62cb442a743af92e4157c134421f0966f8c566bc07acbe9fd
- storage-before-budget.json 9a10f8a3def04d86cf416bc1e49445de2f24d298c5ffedc534c154675f940d27
- storage-after-budget.json 96d05dcc16e346a257944c7dcf349c3f6ab7d45979a2291b777516df712f645c
- storage-missing-price.json 217d434bcbbc0ac8dbec175a5155a6ae336e18020adc0d006ee092f4cdae8f6e

This verifies selected room substrate budgets and controlled native IFC only; no full building quantity coverage, thermal loads, construction drawings, browser editing, automatic task scheduling, unified stage ZIP receiving, external IFC/DWG receiving or real engineering approval. Request integration owner to connect existing authored combined finish tool and regression to the same workbench change/receipt flow, and run exact source CI. #707 merged externally despite exact run 52047417602 plan failure: changed files scripts/validate-project-continuity.mjs and tests/mep-system-design.test.mjs outside declared scope; do not weaken scope or claim exact CI pass. Main run 52052378984 was still in progress when inspected.

## 2026-12-27 continuation: independent native DXF receiving

Claim #54 comment 8112504474; inspected main 517a09fb3a6063cb985334c14ee78979479ff81a (#710 root door regression merged), prior PR head 58106f8dffc893252a54073f933062c6dd40a444. Prior exact PR workflow 52054091556 completed successfully (five required jobs, publish skipped); not proof of the new delta or root registration of the window replay. Current main push 52059088631 queued, another run 52059600503 cancelled at inspection.

Downloaded actual verified publish artifact 17954403669 from that PR run; ZIP SHA256 6461774209745c39ea302f670e903dc9afcf31dd7df5f973a0ebc75648fee5f2 matched GitHub metadata, both ZIP CRC scans clean, 10/10 declared files passed byte count and SHA256. Native git DNS still fails. Reconstructed original replay blob b5d30748e63f6c23b92f658cca04e4106974240b and executed both original cases on the recovered exact PR build. Extended the existing replay with real selected-object plan/elevation DXF writer after IFC reopen, not a new CAD kernel. Node 22.16.0, Python ezdxf 1.4.4. Actual tested blobs replay f99ba221cbc08c0095f873ea12fe3b4a8f2ff66f (6030 bytes), independent validator 962b61418d4e0954125a4164139d64ad57b3c9d4 (5320 bytes).

```sh
node scripts/project-acceptance/replay-native-window-edit.mjs dist /tmp/window-dxf-new
python scripts/project-acceptance/validate-native-window-dxf.py /tmp/window-dxf-new /tmp/window-dxf-reopen-new
```

Both directories must not exist. Outputs: prior 10 IFC/budget files, 8 actual DXFs, 4 drawing-evidence JSON files (22 total), plus 8 independently resaved DXFs and dxf-receiving-report.json. Fixture room/window parameters and CNY rates are those in the original record. Evidence JSON binds the corresponding IFC, budget and drawings to project digest, revision, level and selected window. Independent receiver checks the file inventory, SHA256 and budget provenance, DXF INSUNITS=4 (mm), audit, TA_BIM project/level/object IDs, actual LINE coordinates, plan dimension label/measurement and elevation height, and saves/reopens separate copies. These are reference drawings, not construction details.

| Case | Level | X span before / after (mm) | Elevation Z span (mm) | Plan dimension before / after |
|---|---|---|---|---|
| Office | L01 | 13900–14900 / 13900–15200 | 800–2000 | 1000 / 1300 |
| Storage | L03 | 13900–15300 / 13900–15700 | 8000–9500 | 1400 / 1800 |

8/8 source DXFs opened and audited without errors, 8/8 saved/reopened copies preserved selected window geometry, 8/8 stale drawing checks rejected (four prior drawings tested by both digest and independent width). Original source files not modified. Both native replay cases retained original area and rate checks; 4 IFC round trips, 2 stale budget option rejections, 2 missing floor rate cases. Initial independent receiver failed because dimension entities carry category=dimension rather than window; corrected the test to require category=window for physical LINE geometry only, retaining project/level identity on dimensions. Final full standalone run passed.

Source DXF SHA256, in before plan/elevation then after plan/elevation order:
- Office: 55a7cb6ad9fa4a3e0d396ba8781b190b31a02a7a3c965349a68103079646c3f7; 226af4ab4ea765dda987a83aa139b73355b252f8c6a4e7819395e7700bf6d9b2; 8bbd44854ee0cc3d6452a06151a78c4a7d030e352e42a930e61e3c72a88bd62d; 6a9f73fe5c2712005d46ee10f3deedec0cf1b2a9ed4013c95583179dccd1b530.
- Storage: 7d64e955f983229b73de72b766b40c2a4ecd9000fada6fe56d384c6af3c7e59c; 27d5b60606203c256b05cd96555844f2781c6de57ff1af47142338df90d6be4b; 9dfa70004786b74d2a2d87c75447d7122753d8b71310985b35185938396748fe; 90fc5cfbee3cb232a218b2290f870925cbe62a2eb9c17b67e17f70fb7a6cf31d.

Limitations: ordinary plan/elevation DXF XDATA lacks its own source revision/hash; standalone evidence sidecar binds this test's files only. No general trusted receiver or automatic reissue registered; hash checks are not source authentication. No native DWG, third-party IFC authoring, target CAD client editing/printing/font proof, browser workbench or full building acceptance. Integration owner must register and connect the window replay and existing drawing/receipt interface without inventing a shared contract in this worker. No private project or approval.
