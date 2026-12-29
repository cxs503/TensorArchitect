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

## Independent full registered test and typed DXF receiving check (2026-12-29)

Main remains 37a314d267eb0a097d80113976fce30ed439caf1; push CI 52536240577 failed (integration report 3460/3462, two typed host cases). Recovered workbench artifact 18145406238 (ZIP CRC OK, SHA256 d108c0ba2f01f6944909e4ebe8d8541cc76c5d3de6c7cf2d6555cfd33dda7f9f) and main validation artifact 18152974984 (CRC OK, SHA256 1eb96b925370c516510f5431fd488b22df41559f2e53b4dfa24359f8a018503a). Reconstructed writer and complete registered test from remote #817 head 21078c7712daa768bd35890b4fd772c334fd3bfe; exact blobs cd898084c18bc145615d40dba915ae531e49ef5d and a8fefb2a78173bcfce21f25662f199c5213458d1; seven direct core dependency blobs matched. Initial native execution failed due to absent dist/vendor/earcut.js; restored vendor from the same workbench artifact. Native Node 22.16.0 complete registered test passed 2/2, related tests 31/31 including repeated static imports. Plan check and render check passed on recovered planning snapshot, not the full latest main tree.

Reproduction (repository root, existing synthetic inputs):
```sh
TA_LAYER_DIR=/tmp/ta-layer node --test tests/interiors/window-layer-cuts.test.mjs
node --test tests/interiors/window-layer-cuts.test.mjs tests/interiors/window-host-cut.test.mjs tests/interiors/wall-finish-detail.test.mjs
python tests/interiors/check-window-host-cut.py /tmp/ta-layer
TA_CUT_DIR=/tmp/ta-cut node --test tests/interiors/window-host-cut.test.mjs
python tests/interiors/check-window-host-cut.py /tmp/ta-cut
```

Actual independent Python ezdxf 1.4.4: prior checker reached all eight typed DXF edit/save/reopen operations but failed its fixed unlayered 80-line assertion (observed 130). Revised checker reconstructs each typed section's outer segments and internal interfaces from explicit positive layer thickness, continuous centered boundaries and indexed solid intervals; independently converts actual DXF geometry back to source metres and compares the entire segment multiset. Keeps original diagram coordinate correspondence at 1e-6 paper mm, source-coordinate comparison rounded to 1e-8 m, original file bytes, edit/reopen check and original unlayered 80-line regression. Typed two projects x two revisions x two cuts: 8 files / 130 lines passed; untyped 8 files / 80 lines passed. In copied residential/before plan DXF, moved the first layer interface line (geometry LINE index 4) by +1 paper mm in y, and changed both endpoints of the matching index diagram line by scale/1000 m in y. The new independent checker rejected this coordinated mutation with "typed layer cut mismatch", exit 1. Source geometry and layer/interval data still need independent trusted model binding; this is a file-library receiving check, not target CAD/BIM software, printing, DWG, IFC, real-project or sign-off evidence.

Checker exact tested blob a38d25d8e17c8e44bfa56c7c6d47b234155a619b, commit ea2ebb3e26c20103a1348009433f5057738dab8e. No shared paths changed, no new production algorithm. Retain #817 as draft pending full exact CI and integration-owner review. SCN-003/004/006/011 remain open.
