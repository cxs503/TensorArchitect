# Pinned window finish sheets: complete revision replay (2026-12-29)

WP-015/016; REQ-012/023/027/029; SCN-003/004; #54, follow-up to #814. Base `37a314d267eb0a097d80113976fce30ed439caf1`.

## Failure and correction

The #814 writer used raw measureWallFinishDetail results to compare quantities/budget against compareWindowFinishRevision output, although applyBudgetEvidence replaces those values with candidate and evidence-gated fields. In native Node v22.16.0, both valid synthetic cases failed with `Finish sheets: pinned finish source mismatch: quantities` (0/2 pass). Recovered core source from CI workbench artifact 18145406238 (run 52517290691); reconstructed changed writer using remote source and verified its Git blob 3d122efad62bba6dd2acb865443659ae63ae9a12 against exact main. Direct core dependencies checked against main (window-finish-revision, wall-finish-detail, window-host-geometry, window-reveal-sheet-geometry, production-data, production-drawings, building-project, bim-authoring). This is a targeted native run with reconstructed source/dependencies, not a full current checkout.

Use existing compareWindowFinishRevision(input), compare canonical entire result against supplied revision, and emit from the recomputed result, preserving candidate vs confirmed budget semantics. Existing non-pinned writer unchanged. Trusted digest and native CAD receipt still must be provided/verified by the integration caller; no source authentication or approval inferred.

## Native focused execution

Focused extraction of the two synthetic cases in the registered window-layer-cuts test and the new full-result mutations; Node 22.16.0, `node --test tests/interiors/replay-local.test.mjs` in scratch tree. Fixed production blob cd898084c18bc145615d40dba915ae531e49ef5d. Reproduction in repository: `node --test tests/interiors/window-layer-cuts.test.mjs` (extended existing registered test; complete registered test not run locally). `TA_LAYER_DIR=/tmp/ta-window-layer node --test tests/interiors/window-layer-cuts.test.mjs` writes review index and sheets using the existing test output mechanism.

| Synthetic scope | Width before/after m | Height m | Net face delta m2 | Candidate known cost delta CNY | Confirmed total delta | Native output |
|---|---|---|---|---|---|---|
| residential | 1.0 / 1.5 | 1.2 | -0.6 | -30 | null | 16 files per revision |
| office | 1.8 / 2.4 | 2.0 | -1.2 | -60 | null | 16 files per revision |

Wall source units m; sheet units mm; synthetic explicit rate 50 CNY/m2 for wall, missing skirting/reveal rates. Both sides of both cases executed actual production sheet generation, 64 DXF/SVG files total plus 4 JSON indexes, pinned/legacy file bytes equal for unchanged valid input. Door patches and input unchanged. 22 rejected mutations across both cases: room/frame/opening, source/coordination digest, opposite-side quantity, full delta, selected budget/reveal depth, eligibility, changed pinned input. TAP: tests 2, pass 2, fail 0 (before: pass 0, fail 2). No real project data. No target CAD client or printing verification.

## Integration

Existing opt-in createPinnedWindowFinishSheets(revision,input,side,expectedInputSHA256) signature retained; independently trusted full input digest required; no shared registry edits. Shared archive and workbench must call pinned API, keep raw/native verification, preserve old result invalidation and professional review gates. Exact complete CI, plan checks and receiving-client/real-project evidence outstanding. SCN-003/004/006/011 not closed. No deployment, no merge by this line.
