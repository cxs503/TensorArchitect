# Independent selected-room DXF receiving check (2026-12-28)

Claim #54 comment 8138653852; base main 8dbf73865db480bfb942f4eafc1854262fcb2ae9. WP-016/015, REQ-023/024, SCN-003/004. #754 merged; exact PR head workflow 52214057097 success. This independent receiving tool complements, not replaces, the existing archive association and engineering review.

Actual Python ezdxf 1.4.4, no mock: opened both original synthetic archives from #754 (archive digests match its separately committed WP-015 archive evidence). Verified all listed member SHA256, draft flags, declared sheet set, DXF units=4 (mm), input SHA marker, zero audit errors/fixes; edited one text and moved one LINE start by 1 mm in an isolated copy of each sheet, serialized and reopened it, checked both edits, LINE/TEXT counts, marker, units and audit again. Original ZIP digests unchanged. Office: 22 sheets, 866 LINE, 691 TEXT; storage: 22 sheets, 866 LINE, 694 TEXT. Both 54-member archives. Six negative cases: wrong outer digest, project digest and input digest per archive all refused.

Reproduce with Python and ezdxf==1.4.4:
```sh
mkdir -p /tmp/finish-archive
TA_FINISH_ARCHIVE_CAPTURE=/tmp/finish-archive node --test tests/interiors/level-coverage.test.mjs
python scripts/project-acceptance/finish_dxf_receipt.py /tmp/finish-archive/office.zip --archive-sha "$ISSUED_SHA" --project-sha "$CURRENT_PROJECT_SHA" --input-sha "$CURRENT_INPUT_SHA" > office-receipt.json
```
Repeat for storage.zip. Use independently retained issued digest and current project/input values, not the archive's own claims. During this run the synthetic project/input expected values were read from the fixture manifests; wrong values explicitly rejected. The original run-specific outer digests were independently matched to prior evidence, not permanent fixture constants. Source blob 452316cc7b8278139a0541071c4d9aa4f59caee2 matches executed script.

Font declarations Arial.ttf and NotoSansCJKsc-Regular.otf read; target font rendering/printing NOT verified. DXF editable entity roundtrip in a real independent library, not AutoCAD GUI, native DWG, IFC, BIM edit propagation, engineering approval or formal receiving. Edited copies are in memory only and deliberately not issued as new engineering documents. No shared registration, dependency installation in CI, merge or deployment. Native git DNS failed; exact full-tree plan gates not executed locally. Integrator may call this script with trusted current delivery identifiers as an optional independent receiving gate; retain existing formal acceptance gates.
