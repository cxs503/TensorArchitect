# Joint stage regression — independent predecessor DXF diagnostic (2027-01-01)

Claim #717 / 8261489255, draft #911. This run audited the prior PR909 synthetic window/pipe/finish stage archive, not the newer slab-hole fixture. The latter's source commit 185222cd51b886c2791eef1eab1ea0083da03d7f is retained in this branch; previous session reported its two targeted cases passed, not rerun here.

Actual command (Python with ezdxf 1.4.4):
```sh
python docs/work-packages/WP-006/joint-slab-window-pipe-20270101/pr909-indexed-dxf-audit.py TensorArchitect-PR909-joint-window-pipe-stage-20270101.zip results.json
```
Input bundle SHA256 46eead2eb8584becddbfa012b10467d4a403a05b94662b2b15ee90d7380b5ea4. Script Git blob 609d646bb88c8e196ca01159fb2bc73dcc37ac38.

| Variant | Indexed sheets | LINE/TEXT entities | Unindexed DXFs | Input binding and edit/save/reopen/restore |
|---|---:|---:|---:|---:|
| Residential before | 30 | 2253 | 9 | 30/30 |
| Residential after | 30 | 2252 | 9 | 30/30 |
| Residential missing price/roughness | 27 | 1998 | 9 | 27/27 |
| Office before | 62 | 4882 | 15 | 62/62 |
| Office after | 62 | 4884 | 15 | 62/62 |

All 211 indexed sheets, 16269 supported entities, source input digest and visible full/short source SHA, mm units, indexed primitive count, and readback audit verified; no initial audit errors/fixes. Actual in-memory DXF line-end edit +1 mm, serialize, reopen, restore, serialize and reopen. Original archive member bytes unchanged. In the paired comparison all 92 source digests change, but after excluding only the source-hash text, 78 sheet contents are unchanged and 14 change. All 58 unrelated pipe/finish sheets unchanged. In each project the changed paths are schedule-002, drain-R0-0-001/002/003, finish-R0-0-003/004/008. Wrong-version DXF and tampered visible input hash independently rejected. Five inner ZIP CRC checks passed.

Scope excludes 57 separate BIM/coordination DXFs; only indexed LINE/TEXT production sheets, not a new model or drawing generator. No DWG native client, font rendering, print, full IFC, real project receiving, formal approval or deployment. Fixture-specific control IDs are only in this independent regression, not the product. No private data. SCN-003/004/006/011 remain planned. Exact CI required.
