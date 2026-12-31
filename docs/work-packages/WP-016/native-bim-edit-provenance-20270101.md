# WP-016 — Native CAD edit object provenance, 2027-01-01

REQ-027/028/029, SCN-004/006 remain open. Claim #54 comments 8267583300 and 8267622728. Fixed main 7938bd68dca0c1d18b8010bfabae44fb52bea01d (#908 merged by another flow), prior exact PR CI 53046317258 five required jobs success, publish skipped. Native git DNS failed, no full checkout or local root plan/verify. Direct existing receiver blob 85767469524cd2ae94cd0689ce17517169031e8f and edit snapshot blob e5c04392fc2a15ce5ec0e399517578110c20088b restored and local git hashes match.

Actual inputs recovered from retained synthetic output archives, CRC pass:
- TensorArchitect-native-strict-synthetic-20270101.zip SHA256 13c6093813a3ee82f76ea44c29fe587ac857f92270b33c1aa3ce599ad0ecf4c8.
- TensorArchitect-native-dxf-edit-synthetic-20270101.zip SHA256 91424dad4772801813f9fe2b407ebde01e652536744a1f42446f8de97bf10b24.

Run: extract both archives into INPUT, then:
```sh
python scripts/project-acceptance/test-native-bim-edit-provenance.py INPUT > receipts.jsonl
python scripts/project-acceptance/audit-native-bim-edit-provenance.py DIR EDITED.dxf SOURCE_SHA READBACK_SHA RECEIPT_SHA EDITED_SHA
```

Production caller must pin four hashes from trusted inputs, independently of the candidate; DIR contains the existing native conversion archive files. Units mm; supported modelspace LINE/TEXT attributes, existing TA_BIM string tags, handle-preserving edited DXF. Native conversion may renumber handles, so compare association multiset jointly with supported geometry; edited file must preserve readback handles and all TA_BIM tags. Initial joint comparison failed on three header TEXTs because of zero alignment-point serialization; match the existing strict receiver effective alignment for source/readback only, retain exact per-handle snapshot for edited input. No data changed or deleted. New receiver reports explicit original project revision, sheet, object/level/project/role, before/after supported attributes, and disposition. A drawing header is a drawing-review-only change; a wall projection is a model-object-review-required change, not an inferred wall length/thickness or adopted model update.

Actual results from previous native WASM output and edited DXF files (no new native conversion):
| Variant | Source/readback object-associated entities | Unchanged edited entities | Model review / drawing review | Negative checks |
| --- | ---: | ---: | --- | ---: |
| residential-before | 1672 | 1670 | 1 / 1 | 6/6 |
| residential-after | 1675 | 1673 | 1 / 1 | 6/6 |
| office-before | 2669 | 2667 | 1 / 1 | 6/6 |
| office-after | 2672 | 2670 | 1 / 1 | 6/6 |

Totals: 8688 associated entities, 8680 unchanged, four wall projection change candidates and four header edits, 24/24 negatives. Actual negatives: stale source, stale receipt, stale edited digest, opposite version edited file with recomputed candidate digest, stripped XDATA, changed to another valid object ID with recomputed digest. All rejected. No source overwrite. Inputs are public synthetic only. New source blob 9178a44daf1a24c360b7da3a858d02339710c6f0 (4648 bytes); test blob 9d5d5ce75d139693341431c229b2e98c9613afc4 (3035 bytes). No general CAD edit support beyond stated scope, no inference of authoritative BIM edit, no recomputation of real model, no external CAD/BIM client or print evidence, no full drawing catalogue, shared workbench registration, professional acceptance or signoff. Next owner handoff: map these review candidates to confirmed model commands and dependency invalidation using existing project/model/task contract; reject ambiguous projection edits instead of auto-adopting. No merge/deploy by this worker.
