# WP-016 — Confirmed wall edit candidate, 2027-01-01

REQ-027/028/029, SCN-004/006. Claim #54 comment 8268559121; fixed main cfb9903f94efbe5edeb51e9e449425e71447cc61. #915 merged externally; exact PR 53053071218 five required jobs green; exact main 53056383116 six jobs green. Native Git DNS failed. Restored exact main publish artifact 18368052461 SHA256 948b88446a82af41350fbb7cf1e86c72d9be1151acd599640678718de6e6b244; outer/inner CRC and 10/10 publish checksums pass. Direct building-project, bim-model, bim-drawings blobs match remote edbffbbba8bce6331c88f47537e9c2d96595d794, 9e9c4b343eab5e0cc828c7b304ded2ea504ccdfd, e165cba415acc87880ed4eebb956e7fd3bb891ed. Scoped execution, not a full Git checkout. Node 22.16.0.

Reuse existing merged CAD provenance receiver outputs and canonical applyBuildingCommands, buildingProjectKey, bimQuantities and createBimDrawingSet. A single wall LINE projection change is review-only. Caller supplies explicit old/new thickness in metres, object ID, level ID, handle, review reference and reason; no inference of thickness from drawing displacement. Trusted current model key and separately pinned audited receipt, source drawing and edited file digests required; regenerate original plan from model and compare actual SHA256, including same-ID synthetic variants. Review reference is not authentication or professional signature. Only isolated candidate created, no automatic model adoption. Other drawing review changes remain separate. Caller must run prior independent CAD receipt audit and obtain trusted values from authorized context, never trust candidate-supplied digests or self-asserted flags.

Replay using two retained synthetic ZIPs extracted into INPUT (hashes recorded in prior WP-016 native-bim-edit-provenance-20270101.md); use prior receiver's actual JSONL (or regenerate via python scripts/project-acceptance/test-native-bim-edit-provenance.py INPUT > receipts.jsonl). Command:
```sh
node scripts/project-acceptance/test-confirmed-wall-edit-candidate.mjs INPUT receipts.jsonl NEW_OUTPUT
```
New output must not exist. Input source and edited DXF digests verified and original source DXF regenerated exactly. Four explicit synthetic thickness decisions 0.30 to 0.25 m, NOT inferred from projection or recommended real design. Independent net volume = (wall length * height - sum of hosted opening width * height) * thickness for these non-overlapping rectangular fixtures. Gross independently checked; unpriced material remains null.

| Variant | Net m3 before | Net m3 after | Unrelated quantity rows unchanged | DXF sheets |
|---|---:|---:|---:|---:|
| residential-before | 25.836 | 21.530 | 42 | 5 |
| residential-after | 26.0664 | 21.722 | 42 | 5 |
| office-before | 33.876 | 28.230 | 103 | 6 |
| office-after | 34.1064 | 28.422 | 103 | 6 |

Actual 4/4 isolated candidate models, 290/290 unrelated quantity rows unchanged, all unrelated walls/buildings/levels/spaces/openings/program unchanged, original models unchanged. 40/40 negative checks: stale model key, receipt digest, edited digest, source digest, missing review reference, wrong units, wrong old thickness, wrong object, nonfinite dimension, old receipt against new revision. 52 drawing-set files generated plus 12 candidate/quantity/receipt files. Independent ezdxf 1.4.4 readfile+audit actual saved 22/22 DXFs, 22,801 modelspace entities, mm units, no errors or fixes. Reopen with ezdxf.readfile and assert units==4 and not audit.errors and not audit.fixes. Output ZIP with two audit/log files 66 members, 790233 B, SHA256 0ad254ee3ba32ca0c7b2ea3874af2a04de7617de89b46eb7bbf1e3b6313ce07b, CRC pass. No private data. Source/test blobs df66c402fc0f4d9630c9b20b951f1ee77302ee82 (3871B), f781a1443f9fc458c14eb497fe6e6df3ba4edb5a (4630B).

No root local plan/verify (publish artifact only), no full professional budget, structural/MEP reanalysis, target CAD client, print, native DWG/IFC export or client signoff; drawings are existing coordination set, not 33-category construction catalogue. Owner registration needed: explicit review in current workspace, use existing dependency invalidation on confirmed authoritative adoption, recompute affected disciplines, preserve audit history and reject stale tasks. All four SCNs remain open. No merge or deployment by specialist.
