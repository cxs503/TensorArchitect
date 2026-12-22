# Native solid cross-pair shared wall finish replay — 2026-12-22

Issue #54; WP-015/016; REQ-021/023/024/027/028/029; SCN-003/004/008. Fixed main 6a981817d554b4bf5c075faa2f4d9c22df3ea52d; #620 merged 444dc479a59013eaefaa7de2b93143262191ec07. Existing production path, no new shared registration or workbench action.

**Prior gate failure retained:** run 51078375901, head 8a0e5cffbc6677aa5cde329a76c63513b874d00f, platform-plan job 157716743197 failed because event base 3c383e70c0f969c887c8ecff006c1241dca20445 differed from actual merge checkout base fd3d3de2335a4d91c1bfbc3acc741d47a1e9f576; reported three integration-only paths outside declared scope. Verify skipped; do not treat #620 merge as exact candidate full CI. Integration owner must reconcile the precise-main gate without scope relaxation.

## Reproduction
```sh
node --test --test-name-pattern='solid cross-pair hosts' tests/interiors/reviewed-floor-finish-handoff.test.mjs
node --test tests/interiors/reviewed-floor-finish-handoff.test.mjs
node --test tests/mep-layout/authored-finish-duct-coordination.test.mjs
```
Node 22.16.0, ezdxf 1.4.4. Actual #620 previous-head CI publish source/vendor bundle restored (artifact 17545393784); direct bridge, reviewed-floor delivery, source review script and two modified files checked against fixed main blobs, current multilevel module reconstructed byte-exactly (e1d90c8823fa8d43c4bf5e35c7d3d7ed6c142f3d). Not complete current main local checkout. Native git DNS unavailable.

New generator option --cross-pair=0 or 1 (mutually exclusive with same-level disjoint pairs/windows): four rooms on selected level, two doors within pairs and two opening-free cross-pair walls, both claims refer to the same actual CAD line handles in one nested block. Other storey remains independent. Units m / mm, respectively ASCII / binary DXF, 0 / 37 degrees; depth 4 / 5 m. Every physical cross-pair host has two opposite faces, two room review bindings, one host ID, six linked quantity records; both wall finish faces total 19.2 m2 initially (skirting separately measured). Each complete model has 6 rooms, 19 walls, 3 doors and 28 admitted objects. The selected 4 rooms generate 56 lines. Scope is rectangular full faces only. All prices are synthetic CNY/m2 and explicitly supplied; no regulatory measurement or whole-building approval.

| Case | Ceiling modification m | Selected subtotal CNY before | after | missing rate known subtotal |
| --- | --- | --- | --- | --- |
| A | 2.5 to 2.7 | 7383.20 | 7447.20 | 6647.20 |
| B | 2.5 to 2.8 | 9031.20 | 9139.20 | 8139.20 |

Independent analytic reference: perimeter per pair 4(4+d), floor and ceiling each 8d, skirting area 0.1(perimeter-2*1.2), wall band perimeter*h-2*2.1*1.2-skirt; reveals 0.2(4.2+1.2). Rates 40, 50, 10, 20 and 30 respectively. Changes 64 / 108 CNY; unmodified pair unchanged, all original source bytes unchanged. Missing rate null selected complete total, stale revision, foreign host and altered bytes reject. Internal IFC reimport equals emitted model; SHA256 for every receipt file verified. No external client, drawing signoff, formal engineering acceptance or real project data.

Actual execution: previous pre-cross-pair production module, same new test: 0/2, both rejected cross-pair host. Current exact production module: 2/2. Full native suite first invocation reached nine successful tests before tool timeout; remaining two multi-window cases rerun 2/2. Thus 11 distinct native tests observed passing across invocations, not a single uninterrupted full pass. Existing MEP compatibility 1/1; plan verification/render check pass locally, not PR-range CI. New test/generator blobs 546df92a7aacef19df45e67bf4ff02abcef14f75 and b514c180715e71dcaff089d6a3f601f173daf1a3. No change to production code. Exact new PR CI required. No native DWG target client receipt or real project acceptance. Next: coordinated cross-pair openings and full-level receiving with integration owner, preserve gate against overlap, missing and wrong version.
