# WP-016 — native opening edit, stage reissue and receiving

2026-12-27; REQ-028; SCN-003/004 remain planned. Claim #54 comment 8109313162. Exact repository base 6dd7074ca7d9af10f0c1291bb3ef44b8d161618e, previous script blob 869eaf547d3421b15b70ff016ef8c5e152bce76d; executed amended script 11737 UTF-8 bytes, blob 155bf94481548d4a55f33b05febc8458ad5e0de2. No shared paths changed. Existing stage replay now supports an edit mode with explicit version pins and exclusive output creation; no new engineering kernel.

Execution environment: Node 22.16.0; restored previously passing CI 52022587580 publish candidate artifact 17940978006, outer SHA256 ddb4e2caafe57b667e9c32e577355bb2568b8dbdfd496599d62a2604ba8d017f. Five actual source blobs individually compared to exact current main: bim-authoring-commands.js 1c4b46c2a7cee33a520475056ac0724f9239a1fc; bim-exchange.js c8fe8a8d0dc4f9582c498ed279ddaf9b70c4fb91; design-production.js 2efcfcda20d53367d92719d906dd669ad742c67c; project-tasks/mixed-maintenance-production.js dbe8f5044ba61ace5ae54226628f75efa9c82bbe; project-delivery/stage-receipt.js efdae607a787ec344f46113c3177ff7c01e73ac7. Not a complete current-main dependency comparison. Git ls-remote failed DNS exit 128; no exact new full CI or plan-check locally.

Reproduce after extracting outer and cloudflare-assets.zip into an absolute asset root containing package.json {"type":"module"}:
```sh
node --check scripts/project-acceptance/replay-sloped-maintenance-stage.mjs
node scripts/project-acceptance/replay-sloped-maintenance-stage.mjs /tmp/ta edit /tmp/ta-stage-edit-new
node scripts/project-acceptance/replay-sloped-maintenance-stage.mjs /tmp/ta new /tmp/ta-stage-new
```
Use fresh output dirs. Running edit again at same output dir and invalid mode both exit 1; existing archive bytes unchanged. The existing new mode was rerun, producing exactly the same two ZIP digests as documented in WP-018/sloped-clearance-proof-20261227.md. Old/reject modes retained but not rerun this round.

Two synthetic projects, one-floor office (28 x 18 m) and three-floor storage (40 x 28 m), each only a selected top-floor two-room pair. Door width 1.2 -> 1.4 m, height 2.1 m, reveal depth 0.1 m per side, skirting height 0.1 m. Original IFC native STEP readback passed; applyAuthoringCommands actual update at expected model revision; model revision 1 -> 2, stable ID, original model hash unchanged. Native reissued IFC parsed again, canonical model hash equals edited model. Unchanged room profiles, pipe/other equipment geometry, independent pump result digest and pipe checks. New BIM plan DXF differs; independent pump DXF and plumbing projection DXF byte identical. Native quantity door area +0.42 m². Both editions are native stage-received and new native maintenance receipt replay passes; stale edit, old input against new model, old native receipt against new input and old production baseline against new workspace all rejected. Historical same-version archive remains legitimate, not current live workspace acceptance.

Independent arithmetic: opening face deduction increases by 2 x 0.2 x 2.1 = 0.84 m² across two wall sides. Wall finish area -0.80 m² at synthetic CNY 10/m², skirting -0.04 m² at 20/m², head reveal +0.04 m² at 30/m²; total -7.60 CNY. Room floor area unchanged. Explicit missing floor rate in one room removes only known amount (640 / 800 CNY), does not change native pipe result; coordinated total remains null. Prices are test-only, not regulatory or real cost bases.

| Case | Known before CNY | Known after CNY | Missing rate known CNY | Archive bytes before / after |
|---|---:|---:|---:|---:|
| office | 3691.60 | 3684.00 | 3044.00 | 1979961 / 1978773 |
| storage | 4515.60 | 4508.00 | 3708.00 | 2035826 / 2034569 |

Four physical ZIPs each 72 members, Python ZipFile.testzip returned None for all. SHA256 readback:
- office-before.zip 4a22ab5b381b4491b232b33c9e2b994cad92c5e896bfab2a4adc2cc98aebd468
- office-after.zip 6ad9293c7ab4483d159fc279999d9138d6309104945f915e8adfc5cde5957334
- storage-before.zip fd5d67edc71625b86dfc1ba5c2e737ca6a2a1a829aed307a2fec959276b6485a
- storage-after.zip 3e88bdfed823ad63029c8c6b26bf29de7b21787147c11e69e0671c362b2d9d3b

ZIP binaries are not committed; regenerate with script. Native IFC roundtrip uses the platform importer, not third-party editor or independent OCC. Native model/geometry generation and reissue are actual, not browser persistence or automated impact-task scheduling; the script explicitly regenerates production tasks and pins. The two-room synthetic scope does not establish whole-building or professional acceptance, actual DWG client/print, window changes, full CAD or IFC third-party import, normative compliance or real project approval. No private inputs, merge, deployment. Exact current-main CI 52036143404 failed verify, publish skipped; integration #705 owns root regression/browser repair. Worker claims no current baseline full CI success; root test registration and exact-source integration remain owner tasks.

## 2026-12-27 — exact PR planning gate erratum

PR #707 run 52042163169, job 160913181392: manifest, generated map and 14 planning tests passed, but PR declaration/scope check failed and full verify was skipped. The Work-Package: WP-016 declaration was incorrectly appended to the Refs line. The actual parser in scripts/verify-platform-plan.mjs requires a standalone line starting with the declaration name. Corrected the PR body to put Work-Package on its own line; independent narrow check of the old and corrected declarations against the parser's line-prefix rule and the current WP-016 requirement/scenario/changeScopes found old rejected and corrected accepted. This is a metadata correction, not a rerun of the full verifier or engineering calculation. Latest inspected main e0c01fde8ca3fa4a6da1d83cce9fecfe066de665 (#705 merged), changes disjoint from this PR; main run 52046862025 still in progress at inspection. Comparison against current main confirms exactly the two declared changed paths. Preserve original failure; exact fresh CI, integration owner registration and acceptance remain required. Production reproducer unchanged. No private data, merge or deployment.
