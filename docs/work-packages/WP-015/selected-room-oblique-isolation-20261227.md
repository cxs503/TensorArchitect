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
