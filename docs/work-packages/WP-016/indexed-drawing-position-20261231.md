# WP-016 indexed DXF/SVG position receiving audit (2026-12-31)

Claim: #54 comments 8238819929 and 8238901437. Fixed base 3a0af10fe37af0b5f9f41eb5dabc88d34069f6c7, #869 merged. Exact prior PR run 52859411730 five required jobs succeeded; base push run 52860634059 six jobs succeeded (separate push run 52866589507 cancelled). This change preserves the original #864 length audit and #869 font preflight; no production exporter or shared workbench modification.

## Real execution on existing generated synthetic files

Downloaded GitHub Actions validation artifact 18286987772 from run 52859411730, head aa3ba13e6c909f467833bbd4440ba16e6cb11c7a. ZIP CRC checks passed; SHA256 250b53c56dd6d34e34c195e7478de2285a814dbf2f5f69416f516d90947ba769 matched GitHub artifact digest. Native git ls-remote failed DNS; not a complete current-main checkout. Python ezdxf 1.4.4 actual parsing and write/reopen of isolated negative DXF copies, no mock.

Reproduce with Python and ezdxf installed:

    python scripts/project-acceptance/audit-indexed-drawing-position.py github-actions-artifact-18286987772.zip artifacts/bim-integrated --negative-replay
    python scripts/project-acceptance/audit-indexed-drawing-position.py github-actions-artifact-18286987772.zip artifacts/production-delivery/bim-and-coordination/model-and-coordination --negative-replay

Input: indexed DXF model space mm, SVG paper mm, bounds in metres; use fixed current A3 exporter viewport conventions (orthographic centre 206,136.5 mm; room register sheet centre 132,149 mm). Independent inverse scale, y-axis inversion, position check for matching ordered tagged LINE/TEXT; threshold 0.001 mm, text rotation tolerance 0.000001 degrees. Not a generic parser of arbitrary re-ordered CAD streams. Initial exploratory run used the orthographic vertical centre for room plans and failed; corrected to the observed room register convention; no tolerance relaxation. Actual baseline source archive unchanged. Aggregate results only, no project identity, drawing text, geometry or font binaries.

| Result | Set A | Set B |
|---|---:|---:|
| Sheets | 10 | 6 |
| Paired LINE endpoints per entity | 12382 | 8587 |
| Paired TEXT positions, alignment, heights, rotations and values | 96 | 30 |
| Of paired TEXT, associated dimension labels | 42 | 0 |
| Additional overall dimension values (not positions) | 14 | 12 |
| Max position error mm | 0.000004965 | 0.000004900 |
| Negative mutations rejected | 4 | 4 |
| Unpaired overall dimension LINE positions | 42 | 36 |
| Unpaired DXF title annotations | 30 | 18 |
| Unpaired SVG paper annotations | 85 | 60 |

Negatives actually wrote and re-read separate DXF copies: translate a non-dimension line 25 mm without changing length, change text value, move text alignment point 25 mm without changing insertion point, rotate text 15 degrees. All rejected with position, value or rotation mismatch; source archive SHA unchanged. Local tested script Git blob a652d0906d62ca724af2db0da1f7c9bbedcf6867, 9687 bytes. This extends earlier length-only verification, not a replacement for it.

## Limitations and integration

This is a supplementary receiving diagnostic, callable from the existing acceptance scripts. No new workbench user action, shared exporter or production registration. Exact proposed full CI and integration owner approval required. Not full drawing geometry against original BIM, not all 33 drawing categories or node details, not new independent residential/office model execution. Overall dimension lines and title/paper-only annotations remain unpaired; this does not establish rendered text, hidden line removal, physical printing, target CAD DWG/IFC editing, actual project receiving or signature. SCN-003/004/006/011 stay open, no merge/deploy, no private project processed. The next useful scope is model-linked missing drawing categories and actual client plot/receiving evidence, not more length-only testing.
