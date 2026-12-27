# Selected authored-room finish: separated oblique wall isolation — 2026-12-27

WP-015 / REQ-023, REQ-024 / SCN-003, SCN-004; #54 claim 8113374490. Exact inspected main 517a09fb3a6063cb985334c14ee78979479ff81a. Independent of #711 and #714; no shared files changed.

## Production change

Existing `reviewAuthoredRoomFinishBoundary` and `measureAuthoredCombinedRoomFinishBudget` reuse the same read-only projection. Previously every nonorthogonal same-level wall blocked the selected rectangular room, even when separated from it. The new adapter excludes only a nonorthogonal straight wall whose room-local centerline AABB expanded by a full authored thickness plus the existing 1e-8 m tolerance is strictly separated from the room along at least one axis, and never an explicitly named boundary host. Authored wall geometry is the native finite straight wall-cell geometry; its lateral extent is half the effective thickness. Full-thickness expansion is deliberately conservative. All orthogonal wall processing is unchanged. Near, intersecting or uncertain oblique bounds still throw; this is not support for nonrectangular rooms or whole-floor coordination. Excluded wall IDs are retained in the existing measurement receipt (only when nonempty); the source model and its original digest remain intact. Openings on excluded remote hosts are not selected or counted. No estimate for those objects or professional signoff.

## Actual execution

Recovered exact previous #711 successful PR publish artifact 17957297447 (run 52061064191, 5 required jobs success; publish skipped; cancelled run 52061008437 retained). ZIP SHA256 a73886adec04af4e6d67c0240b0e323ab12d5eb7f7f336eee519487c5990735d matches GitHub; outer and nested CRC scans clean; 10/10 publish checksums and lengths match. Recovered original target module Git blob 976308d8a397ce1485e531d8d6e8ef7005f7278d equals inspected main. This is a targeted native regression against the recovered runtime, not a complete new-source CI or exact dependency audit.

```sh
node --test tests/interiors/authored-room-oblique-isolation.test.mjs
```

Actual Node v22.16.0. First fixture attempt failed because warehouse was not an allowed room kind (corrected to storage); with corrected fixtures, unchanged source failed 2/2 with RangeError: nonorthogonal wall on selected level: OBLIQUE. Patched existing source, same corrected test: 2/2 passed, 0 failed (283 ms reported). Patched source Git blob 1f44caca143c56a7e997f78059f673780553471c (20753 bytes); test cf1f0459378133e30d6369713192b0adae52dce1 (5044 bytes).

| Synthetic scope | Local room | Rotation | Window H / width change | Floor m² | Delta known CNY | Near/inside negative |
|---|---|---|---|---:|---:|---:|
| Single-level office | 4 x 5 m | 0° | 1.2 m / +0.3 m | 20 | -1.80 | 2/2 refused |
| Three-level storage selected upper room | 6 x 4 m | 30° | 1.5 m / +0.4 m | 24 | -3.60 | 2/2 refused |

Explicit 0.2 m wall, 2.5 m ceiling, 0.1 m reveal depths; synthetic CNY/m² rates floor 40, ceiling 50, wall 10, skirting 20, reveal 30. Baseline without remote wall and same-room with separated wall have identical quantities and known subtotal. Existing BIM edit widens window, immutable original digest; independently check floor W*D, wall deduction -H*dW, reveal +0.2*dW, known subtotal change (-10*H+30*0.2)*dW within 1e-8. Two stale input pins rejected; missing floor price retains known subtotal and null selected total in both cases. Two near and two intersecting oblique hosts rejected. Both cases retain wholeProjectBudget=null and engineeringApproved=false.

No source geometry from an actual commission. No browser/workbench automation, native DWG, whole-level geometry, installed finishes or formal receiving evidence. New test requires integration owner root registration under existing architectural regression entry; do not modify shared test registration on this line. Native Git DNS resolution failed; normal authorized connector used. Full plan check/render and exact-source complete CI not executed locally (publish artifact does not include repository test/plan tooling); required before integration. #711 remains a separate verified draft. No merge or deployment.


## Multilevel paired-room consumer continuation (2026-12-27)

#54 claim 8114473240. Inspected main 52b27f09094dcddbfce5ca5df64b1c2196e7daf6; prior draft head 1a10ca11137bcfec19d478d551098f04e3b46d66. Main is one commit ahead, modifying integration-owned delivery-review files only; exact new combined CI still required. Integration owner registered the existing test in tests/architectural-design.test.mjs, blob 112b88bbd72ab5307579c2d06d1bc20d109ff561; this continuation does not change that root. Old run 52066223782 validation artifact 17959292947 SHA256 68fc25210a59ff3d570e290f95eb1356216819af52bdf4aea6cbdb722a668211 verified; CRC clean. Its complete TAP showed 3276 passed, 1 failed (static specialist registration). Prior exact #711 CI 52061064191 confirmed five required jobs passed, publish skipped. New #715 CI at the integration registration head was queued when inspected.

Recovered #711 runtime artifact 17957297447 again (outer/nested ZIP CRC, original SHA256, 10/10 publish checksums verified). Original bridge blob 976308d8a397ce1485e531d8d6e8ef7005f7278d; patched bridge exact #715 blob 1f44caca143c56a7e997f78059f673780553471c. Six directly used modules (authored-multilevel-finish, bim-authoring-commands, bim-model, bim-authoring, building-project, production-data) matched remote head blobs. Other transitive dependencies not exhaustively compared. Executed only the appended two new tests with the same original imports and source/near helpers on Node 22.16.0: old bridge 0/2, RangeError nonorthogonal wall L02-OBLIQUE and L03-OBLIQUE; patched bridge 2/2, zero failed, 526 ms reported. Exact appended source 5076 bytes, Git blob 638e0e885579553a36b86e2960a9249a0cdba555; readback full test blob 8d1237ca91e5b196c4fddacd7ece01c818aff253. Full combined test file and exact root CI not executed locally. Reproduction: node --test tests/interiors/authored-room-oblique-isolation.test.mjs.

| Synthetic selected scope | Room size | Rotation | Selected rooms / lines | Base CNY | Edited CNY | Missing ceiling rate known CNY |
|---|---|---:|---:|---:|---:|---:|
| Two-level office | 4 x 5 m | 0 deg | 4 / 56 | 9031.20 | 9023.60 | 8023.60 |
| Three-level storage | 5 x 6 m | 20 deg | 6 / 84 | 19570.80 | 19559.40 | 18059.40 |

Native measureAuthoredMultilevelFinish on one explicit paired room set per level; one separated oblique wall on upper level. Reference without that wall and modified source give identical priced rows. Existing BIM authoring commands widen only the upper shared door (1.2 m to 1.4/1.5 m, height 2.1 m, wall thickness 0.2 m). Independent delta dW*(-2*H*10-2*0.1*(20-10)+0.2*30) = -7.60/-11.40 CNY. Rates explicitly synthetic CNY/m2, as above. All unaffected floor line records identical; stale source rejected; original digest unchanged; missing upper room ceiling rate preserves other floor rows and gates selected total to null, without silently filling price. Both upper room receipts retain excluded wall ID. wholeProjectBudget null and engineeringApproved false. No new production algorithm or new root registration, no automatic workflow scheduling, no complete building scope inference, no actual project or signoff, no merge/deploy. Native Git DNS failed, authorized connector readback used.
