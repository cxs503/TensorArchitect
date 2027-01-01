# WP-016 — Native model budget handoff replay (2027-01-01)

Refs #54 comments 8269667127 and 8269689503; continuation of draft #916, fixed main cfb9903f94efbe5edeb51e9e449425e71447cc61. REQ-027/028/029; SCN-003/004/006. Reuse current normalizeConstructionBudget and calculateConstructionBudget, not a new costing engine. Selected single native object per row only, source packet project ID/revision/key and row sourceProjectKey must match. Caller explicitly supplies canonical scopeCode, owner discipline, quantity source/unit, measurement basis, rate/currency/source/date and factor. Identical object+scopeCode entries with identical substantive normalized fields count once; preserve all reporting sources and stable SHA256 scope identity; conflicting duplicates rejected. Caller must provide trusted packets, authoritative scope codes and correct scope ownership; distinct codes are not inferred to be aliases. Multi-object and manual quantities are not supported by this adapter; no full project budget, approval, signature or model adoption. Required disciplines remain explicit and missing ones remain missing. An unpriced item stays null, not zero. Output is review-only, always scopeDeclaredComplete:false and totalCost:null.

Actual retained public synthetic archive TensorArchitect-confirmed-wall-edit-synthetic-20270101.zip (SHA256 0ad254ee3ba32ca0c7b2ea3874af2a04de7617de89b46eb7bbf1e3b6313ce07b, CRC pass). Recovered exact main publish artifact 18368052461 (outer/inner CRC, 10/10 publish checksum pass); native Git DNS still fails. Direct production blobs construction-cost 09827a7b930974ad1d8569f738aa40bd40852897, building-project edbffbbba8bce6331c88f47537e9c2d96595d794, bim-model 9e9c4b343eab5e0cc828c7b304ded2ea504ccdfd match remote. Scoped execution, not full current checkout. Node 22.16.0.

Unpack archive to INPUT; from source root run:
```sh
node scripts/project-acceptance/test-confirmed-wall-budget-replay.mjs INPUT NEW_OUTPUT
```
Output directory must not exist. Four actual candidate models verified against original candidate model keys, reconstruct source thickness/revision and verify source key. Explicit synthetic rates 100 CNY/m3 wall and 20 CNY/m2 window, another wall unpriced. Two input packets with four rows per version, one shared duplicate, three unique items, one unpriced. The known subtotal changes by the independent net wall volume delta times synthetic rate; both unrelated quantity/cost rows unchanged for each wall-thickness edit. Reversing packet order yields same report. Tested stale packet/row, conflicting price, owner discipline, unit or basis, missing scope code, multi-object/manual input, duplicate source and duplicate source row. No actual commercial rates or legal measurement claims.

| Variant | Known before CNY | Known after CNY | Delta CNY |
|---|---:|---:|---:|
| residential-before | 2660.40 | 2229.80 | -430.60 |
| residential-after | 2668.08 | 2233.64 | -434.44 |
| office-before | 3464.40 | 2899.80 | -564.60 |
| office-after | 3472.08 | 2903.64 | -568.44 |

4/4 actual paired calculations, 8/8 duplicate occurrences removed across eight reports, 8/8 missing rates preserved, 8/8 unrelated item pairs unchanged, 44/44 negative checks. Scope remains incomplete. Source blobs 9914c06634b304c3eedfa15f60d0c7e737faae34 (2900 bytes), ba0f9b7c94706e0212f6265df409a4b48630dfd0 (4153 bytes).

Prior exact #916 run 53059472304: platform-plan, blender-bridge, independent-engineering, release-staging-policy passed; verify failed AFTER Build and verify (3591 passed, zero failed). Actual validation artifact 18370341503 CRC pass; artifacts/project-models-browser.json records WP-002 construction-round-trip page.reload 25000 ms timeout at validate-project-models.mjs:147:44; beforeunload dialog present, no page errors or mutation requests. Initial failure retained, no claim of flaky-only root cause. Shared test/UI belongs to integration owner; do not change timeout or guard here. New exact CI and owner registration required. No full root local verification, MEP/structural budget merging, complete 33-category drawing set, actual target client acceptance, real project or formal signoff. No merge/deploy/private data.
