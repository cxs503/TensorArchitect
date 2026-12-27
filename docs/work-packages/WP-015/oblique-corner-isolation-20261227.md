# WP-015 — conservative oblique corner isolation (2026-12-27)

REQ-023, REQ-024; SCN-003, SCN-004. Claim #54 comment 8115525355. Base 0b76016570462d00bc657d41a248021fd72c4dcf; synthetic fixtures only.

Recovered main run 52074505105 validation artifact 17962908034 (SHA256 5438b3da1ed141776f76a3ee314da84fe128e960e87c49bad60addf51e8578b2), publish artifact 17962804204 (SHA256 cbce3eb82cdd51e3827736d02c1d329ea72ac49c745fabddc2d97a2835156f72). Both outer ZIP CRC valid, publish inner CRC valid, 10/10 publish checksums, source/vendor archive CRC valid. Main TAP 3285 passed/0 failed including all four #715 tests. Prior exact PR run 52073113889 failed planning changeScopes for three integration paths; verify skipped. Recovered main targeted file independently rerun 4/4.

Existing rectangular authored finish production adapter; no shared contract changes. Closed segment clipping against rectangle expanded by full wall thickness + EPS (m); retain explicit boundary-host refusal and near/touch/intersection refusal. Conservative over-expansion and parametric EPS refusal retained. Office (4x5 m) and rotated storage (6x4 m) independent cases: synthetic 0.2 m wall from (W-1,D+2) to (W+2,D-1) has overlapping coordinate extents but misses expanded corner. Tangent nominal corner (W-1,D+1.4) to (W+1.4,D-1) must refuse. Original near and crossing negatives retained. No nonrectangular supported room inference.

Node 22.16.0:
- New assertions against unmodified main exit 1, 2 pass / 2 fail; both failures "nonorthogonal wall on selected level: OBLIQUE".
- Patch exit 0, 4 pass / 0 fail. New corner quantities and known subtotal identical to baseline, both tangent negatives refused. Original external-window deltas -1.80/-3.60 synthetic CNY, missing rate and stale source refusal remain; multilevel -7.60/-11.40 CNY with unaffected floor rows unchanged.
- Reproduce: node --test tests/interiors/authored-room-oblique-isolation.test.mjs
- npm run plan:check and npm run plan:render -- --check passed (not PR-specific gate).
- node --test tests/architectural-design.test.mjs timed out locally after 30 s, 151 ok records, zero not-ok in incomplete log; NOT a full pass.
- Exact tested blobs production 45354eb1859489d15ef1714472672efd8627fd8b (21261 bytes), test de37ca05788ccf65ecab0966b16299dea2128e25 (10776 bytes). Existing root registration unchanged; exact new CI and integration review required. No actual browser, external DWG, whole-building, private project, approval, merge or deploy.
