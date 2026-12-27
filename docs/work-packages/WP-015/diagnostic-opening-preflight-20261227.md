# WP-015 — Diagnostic selected-door preflight (2026-12-27)

Refs #54; REQ-023, REQ-024; SCN-003, SCN-004. Synthetic-only, no actual engineering approval.

## Failure and scope

The geometry-only refusal of a selected room pair could skip validation of the pair's shared opening identity, allowing a nonexistent door to be classified as merely blocked geometry. The opt-in existing measureAuthoredMultilevelFinishPartial now checks each selected pair before executing any measurements: explicit active door and host, same selected level, one opening on host, exactly one explicit opposite face per room. Existing strict APIs and final measured opening-coverage checks are unchanged. These input declarations are not actual geometry or reveal coverage evidence. A blocked pair remains wholly unmeasured; no selected-scope total or whole-project total is asserted.

## Reproduction

Base a9bad0a9422b79b47bd0ba1f5f366463da31d9f9. Reconstructed from successful main publish archive artifact 17973694117 (SHA256 c699f3b2b47ebed42bf409e573b898566b9d4af6979ff8f07a8649817b66a733), source and vendor archives extracted, applied exact #730 deltas. Three base blobs matched current main: bridge 66e1585b521e83479e64fef665474e586dba13b2, multilevel 4215f83fbd48b000ee68ab2d5d63a61d59b9d3cc, test 70d23d28c96b0798e0a9aed8317fd6179f90a574. Other transitive files not individually proven at new main; exact CI required. Native git DNS failed; no mock.

Node 22.16.0. Existing fixture and public synthetic geometry at room depths 4 and 5 m, upper room corner cut 0.3 and 0.6 m. Inputs: project revision and SHA256, explicit paired room IDs, shared opening ID, wall IDs and side, authored coordinates/height in m, area m², synthetic CNY rates. Actual lower-floor rows and known subtotal remain identical to full valid base; original model JSON unchanged.

| Case | Rows retained | Known subtotal CNY | Complete selected total |
| --- | ---: | ---: | --- |
| 4 m / 0.3 m | 28 | 3691.60 | null |
| 5 m / 0.6 m | 28 | 4515.60 | null |

Both cases refuse missing door ID, cross-level door, absent selected host face, same-side claim. Earlier regression retains stale/repeated inputs, missing-rate isolation and invalid sibling ceiling rejection.

- Before production change: node --test --test-name-pattern='diagnostic opening preflight' tests/interiors/authored-multilevel-finish.test.mjs: 0/2 pass, both "Missing expected rejection." at missing door assertion.
- After: node --test tests/interiors/authored-multilevel-finish.test.mjs: 11/11 pass (both new cases pass).
- Related real modules: node --test tests/interiors/authored-multilevel-finish.test.mjs tests/interiors/authored-combined-room-finish.test.mjs tests/interiors/authored-joint-combined-room-finish.test.mjs tests/interiors/authored-room-oblique-isolation.test.mjs tests/interiors/authored-shared-door-finish.test.mjs tests/interiors/authored-room-finish-snapshot.test.mjs tests/interiors/window-finish-revision.test.mjs tests/interiors/room-horizontal-finishes.test.mjs tests/interiors/room-wall-boundary.test.mjs tests/interiors/wall-finish-detail.test.mjs: 170/170 pass.
- npm run plan:check and npm run plan:render -- --check pass locally (not PR changed-file scope or exact main gate).
- Tested blobs: multilevel f395fb4458af98808de303e0307ad8d1bc9391f0, test c55d14e4c45950f1d06901be0562afc8d7cf6791. 31752 combined bytes.

## Handoff and remaining limits

Existing diagnostic interface only, no new shared registration. Integration owner retains workbench registration and exact CI/merge. Opening kind, phase and multiple-opening prechecks not separately exercised by new negatives; blocked pair's unexecuted geometry/price checks remain unverified. Nonrectangular room measurement and same-level partial calculation remain unsupported. No private project, deployment, target-client acceptance or signoff.
