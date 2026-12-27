# WP-018: one-sided clearance proof for sloped straight circular pipes

Base: 9418fb260d8e17833f39b5f327b4313e21623427. REQ-021/024; SCN-003/004. Synthetic only.

The finite flat-ended cylinder with outer radius r is a subset of the capsule (axis segment Minkowski sum with closed ball of radius r). A strictly positive native capsule margin after wrapping and the explicitly supplied clearance is sufficient to clear the selected envelope. Negative/zero margin is NOT sufficient to classify a finite-cylinder collision; retain the nonhorizontal object in unreviewed. Horizontal results are unchanged. No access-path, fitting, structural obstacle, code or approval inference.

Input: existing selected pipe geometry start/end XYZ in m, diameter and wrapping in m, zone min/max XYZ and required clearance in m, sources and current project/locator pins. Output: existing round and mixed maintenance reports and receipt; positive nonhorizontal proof includes classificationMethod and null bareRelation/wrappedRelation (not evaluated). Integration owner should ensure consumers accept these nullable relations and retain replay/tool-version compatibility; no shared changes made.

Independent local numerical check (Python Decimal analytic and scipy.optimize.minimize_scalar): for two synthetic sizes (diameter 0.10/0.16 m, rising axis delta z 0.08/0.16 m), both axis XY endpoints inside the zone and lowest endpoint above its top, segment-box distance equals lowest endpoint height above zone. With wrapping 0.02 m and requested clearance 0.05 m, gaps 0.12/0.07/-0.02 m from bare radius produce margins +0.05/0/-0.09 m in both sizes, all six matched within 1e-12 m. Only positive case is clear. This is independent geometry arithmetic, not native module execution. The test extends the existing same two-level synthetic fixture; separate-use building is not verified.

Reproduce: node --test tests/mep-layout/authored-ceiling-round-maintenance.test.mjs; npm run plan:check; npm run plan:render -- --check. Native regression and exact full CI pending; Git clone DNS exit 128. No actual project or target CAD/BIM client acceptance. No deployment or approval.


### 2026-12-27 independent generated-building kernel regression

CI run 52014540728 on previous exact head 8b179819d664ae5b3f7b6fde3914e34dc8788e73: five verification jobs passed, publisher skipped; verify job 160826089262 recorded 3265 passed/0 failed. Validation artifact 17938951901 and publication-candidate artifact 17938847200 were downloaded, SHA256 matched the GitHub digest, outer and inner ZIP CRC checks passed and all ten publish checksums matched. Restored native pipe-clearance, BIM model, building-project and production-data source blobs match the reconciled head ad2478302e7490ac9b8816a0dca8a36eb663b254. No deployment was performed.

Executed the added regression body in isolation using actual Node 22.16.0 and the restored source (no mock). Two independently generated synthetic office BIM projects: 1 floor, 28 x 18 m, 0.10 m pipe with 0.02 m insulation, diagonal descending axis; 3 floors, 40 x 28 m, 0.20 m pipe with 0.03 m insulation, vertical axis. Both use explicit maintenance box and 0.05 m requested clearance. Analytic margins +0.05/0/-0.04/-0.08 m matched all eight cases within 1.5e-15 m, including all eight endpoint-reversed reruns. Native capsule status clear/boundary/insufficient/envelope-conflict respectively. The control pipe remained unchanged, six stale model combinations and eight missing insulation-source inputs were rejected; originals were unchanged. The preliminary undersized 14 x 12 m layout generator probe correctly failed floor-capacity feasibility; it is not a passed clearance case.

Reproduce in registered suite: `node --test tests/mep-layout/authored-ceiling-round-maintenance.test.mjs`. The new isolated regression passed 1/1; complete amended registered suite and exact new CI remain pending. These are independent scale checks of the actual shared native kernel, not a second full mixed-maintenance/workbench acceptance, a finite-cylinder collision proof, manufacturer access acceptance, actual-project review or formal approval. Nonpositive oblique capsule results must remain unreviewed at the maintenance adapter boundary.


### 2026-12-27 native stage receipt, dual-version compatibility

Integration review #697 comment 8104240974 requested actual old/new stage compatibility without shared receiver edits. Downloaded publish candidates 17941340904 (main 1cd0df2ede3b76a46fc8795d6dd083d2f93c63a5, run 52021234377, SHA256 166b92412203895749055964dd642bc87d1991fe7ebf96eab07f69e5a6bc7ec4) and 17940978006 (PR head 52dfc1603fb048e40a5f9fd8f4b652fd83303c03, merge tree f4678051d817449d596f4077342823b31b16c6c4, run 52022587580, SHA256 ddb4e2caafe57b667e9c32e577355bb2568b8dbdfd496599d62a2604ba8d017f). Both actual outer digests matched GitHub; outer and inner CRC passed. Recursive core diff has exactly one changed file, authored-ceiling-round-maintenance.js; old/new Git blobs 439a78c8e568b92f7da768b5e7ecebae0c5b1108 / ce46589b68687e7e47843a0e23e738814d1b8fa6.

Run Node 22.16.0 using the native source trees. Extract each outer ZIP then its cloudflare-assets.zip into separate absolute directories; put a package.json with {"type":"module"} in each extracted asset root for Node. From repo run:
```sh
node scripts/project-acceptance/replay-sloped-maintenance-stage.mjs /tmp/old old /tmp/stageout
node scripts/project-acceptance/replay-sloped-maintenance-stage.mjs /tmp/ta new /tmp/stageout
node scripts/project-acceptance/replay-sloped-maintenance-stage.mjs /tmp/ta reject /tmp/stageout
```
The standalone script is the executed source (6222 UTF-8 bytes, Git blob 869eaf547d3421b15b70ff016ef8c5e152bce76d). Generates two new synthetic authored-room BIM projects (office 1 floor 28x18 m, storage 3 floors 40x28 m, one selected adjacent-room pair on top floor, 0.10/0.16 m pipe, slope rise 0.08/0.16 m); all dimensions, finish rates and clearance are explicit synthetic inputs, not real prices/conditions. Calls existing createDesignProduction, createProductionDelivery and receiveStageDelivery, with independent pump task. Initial fixture failed duplicate authoring ID N1; corrected distinct wall IDs before successful runs.

All four newly generated full stage ZIPs (72 members each, CRC passed) received by their corresponding native source version; two old ZIPs rejected by new receiver with native replay mismatch even with correct archive SHA256, and original ZIP bytes remained unchanged. Old/new design-production.json, resolved maintenance input and frozen project-baseline.json were byte identical within each project. Maintenance input SHA unchanged and result SHA changed; independent pump result SHA identical across both versions/projects (2f397ad5b3042df99dd257580e8dcd128b637772b88978a6c8864f123d451c77). Old native review leaves positive capsule margin unreviewed; new actual native result classifies clear for selected envelope, margins 0.04999999999999992 and 0.05000000000000106 m. Known selected finish subtotal unchanged at synthetic CNY 3691.6 and 4515.6 respectively. The old report does not acquire a new classification silently.

| ZIP | SHA256 | Bytes |
|---|---|---:|
| office-old.zip | 012db2b207a875a50ea2eed848db93bf9c2791449519314a33a21c6912aec8eb | 1979141 |
| office-new.zip | 311b17279ced98d062ef7172464815b5b516cd36115fbf266ccfde887d539a41 | 1979912 |
| storage-old.zip | 14e6279ad23b8e1a06894181498fff8ea4a06109b734ceebe0426557cf7dff19 | 2034988 |
| storage-new.zip | c678d070f700f6286983e7360e99e73b3985c6448a7c1513a0554d8cbf352b48 | 2035770 |

ZIPs are generated by the reproduction script, not committed binaries or pre-existing user archives. This proves same-version stage receipt and fail-closed behavior for the tested changed outcome. Tool version currently still 1.0.0; integration owner must select explicit compatible replay or regeneration workflow before claiming general historical compatibility. No shared receiver changes, no full browser/edit/save test, no geometry revision comparison in this specific dual-version experiment, no real project, full-building coverage, formal acceptance or deployment. Existing registered tests are unchanged; standalone reproduction and amended exact PR CI are separate. No private material used.

Delivery scope erratum: #697 was externally merged during the evidence write, at head 6fe49119dd0bc286314cb21346bac2b160a91c85. Exact PR run 52035822306 failed the platform-plan changeScopes check: the reproduction script under scripts/project-acceptance/ belongs to WP-016 (REQ-028; SCN-003/004), omitted from the original WP-018 PR declaration. Full verify was skipped. No exact-head CI pass is claimed. The script's readback blob is present in main b8ce5101daaf0ba376657c1b09780a30a3cf07c4; this evidence-only follow-up preserves the actual execution record and failure. Integration owner handles merged-baseline qualification and shared registration; no worker merge or deployment.
