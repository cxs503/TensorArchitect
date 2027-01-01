# Fresh native frame replay to ideal closed hoop screening (2027-01-01)

WP-010/011; REQ-014/015; SCN-003/004; claim #52 comment 8268561999.
Base cfb9903f94efbe5edeb51e9e449425e71447cc61, main run 53056383116, 3591/3591, six jobs success. Validation artifact 18367548710 SHA256 969c44158f10f0129753f6093be4174678f931c5d02069cc8bcaf823f5ab759e, CRC passed; TAP frozen stage two/four storeys 16338.470725/20074.160307 ms, 364/760 candidate-only bars, physicalCount 0, oldRejected true. No claim of repeated-run performance reliability.
Native git DNS failed (exit 128). Workbench artifact 18368885322 SHA256 76201ab1b57d0105d155915f43f928d0d56c4eee4166198495d15107c2eb20b4; embedded source ZIP SHA256 d1d1276c53441b2d26f8236d0517af4331c56c710359197b17dca5661ff33cdf, CRC passed. Original three source/test blobs matched GitHub exact base. First targeted attempt failed before tests (ERR_MODULE_NOT_FOUND, dist/vendor/earcut.js from bim-geometry.js, exit 1; 125.003223ms, original failure TAP SHA256 3005923da1850e73f4fc3abdc4dabeda1dc6668755b9dbfb5b141dd2622dbf53). Restored actual vendor/earcut.js from same workbench, blob e71508d867332e0f6a2ccb9658f71f45f07d161d. Node 22.16.0.

## Reproduce

`node --test --test-name-pattern='fresh frame replay supplies hoop' tests/structural-detailing/bim-footing-screened-reference.test.mjs`
`node --test tests/structural-detailing/bim-footing-screened-reference.test.mjs`
`npm run plan:check`; `npm run plan:render -- --check` both passed.
Full specialist file 11/11, 23.30 seconds wall, peak RSS 532988 KiB, exit 0; raw TAP 44395 bytes SHA256 8adedd564f6a14483dcc7240f7d7dd747dddc13c695cfb294b1dd5a1cfaf837d. Full raw local file not included in this evidence; exact CI reruns registered root test.

## Interface and independent check

Call selectRcMultiSurfaceHoopsFromFreshReplay(raw, preview.surface.frameSectionReference) with original explicit hoop candidate request and expected replay hash. Authentic same-process fresh linear RC replay only; no serialized result trusted. Existing standalone entry remains. No new shared registration or automatic workbench adoption; integration owner can call the exported function. Explicit inputs: local signed shears in N, torsion in N m converted to N mm, geometry and truss lever arms in mm, steel MPa, density kg/m3, pitch and station coordinates in micrometres; use current member/object/section mapping, source labels and simultaneous combination stations. No inferred inputs. Independent arithmetic checks all 120 simultaneous demand rows against direct shear and torsional flow, deep equality with standalone actual solve, exact input unchanged. One invalid cover blocked per independent fixture, 9/19 remaining members identical. Rehashed edited receipt, copied receipt, stale replay input and wrong result digest rejected. Nominal ideal closed rings only: no strut/longitudinal torsion, hook/anchorage, joint/confinement, actual capacity, mesh admission, formal BIM/quantity or engineering approval.

## Actual final targeted TAP (1033 bytes; SHA256 df87adac034f42848663ad24e09fe58c05838e82fa2461db71100f60608fb708)

```text
TAP version 13
# FOOTING_BALANCE {"caseId":"G1","revision":1,"expected":128000,"actual":128000.0000000001,"errorN":1.0186340659856796e-10}
# FOOTING_BALANCE {"caseId":"G2","revision":1,"expected":192000,"actual":192000.0000000001,"errorN":8.731149137020111e-11}
# FRESH_FRAME_HOOPS {"storeys":2,"members":10,"cases":40,"rings":230,"maxError":0,"unchanged":9}
# FOOTING_BALANCE {"caseId":"G1","revision":1,"expected":196000,"actual":196000.00000000003,"errorN":2.9103830456733704e-11}
# FOOTING_BALANCE {"caseId":"G2","revision":1,"expected":294000,"actual":293999.99999999994,"errorN":5.820766091346741e-11}
# FRESH_FRAME_HOOPS {"storeys":4,"members":20,"cases":80,"rings":468,"maxError":0,"unchanged":19}
# Subtest: fresh frame replay supplies hoop screening from current multi-storey solve
ok 1 - fresh frame replay supplies hoop screening from current multi-storey solve
  ---
  duration_ms: 1744.195374
  type: 'test'
  ...
1..1
# tests 1
# suites 0
# pass 1
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 1871.039893
```

No mock, private commission, deployment, approved engineering or signoff. Exact new PR CI pending.
