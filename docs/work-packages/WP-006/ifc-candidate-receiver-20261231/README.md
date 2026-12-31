# Independent IFC candidate receiver diagnostic — 2026-12-31

Fixed base f640a514389e8ad1bbfd12eb0bba26bb0aec9aee (#902 merged after exact PR run 52978386638: five required checks success, PR publisher skipped). Claim #717 comment 8257361597. This is evidence only against the actual six previously generated #900 synthetic frozen-stage archives, not a fresh production run.

Input: TensorArchitect-PR900-combined-stage-evidence-20261231.zip SHA256 b35e47f8589a12cce9b70143404f019fd46e3b7178f93dcc26f23dee7c75c318 (previous session attachment; no private files).
Commands (Python 3.13, standard library; do not use -O):
- python audit.py /path/to/TensorArchitect-PR900-combined-stage-evidence-20261231.zip
- python negative.py /path/to/TensorArchitect-PR900-combined-stage-evidence-20261231.zip

Actual results:
| Storeys | Revision | Review-only bars | Hosts | Unmapped analysis objects | Candidate IFC entities | Manifest hashes |
|---|---|---:|---:|---:|---:|---:|
| 2 | after | 364 | 8 | 8 | 17107 | 81 |
| 2 | before | 364 | 8 | 8 | 17107 | 81 |
| 2 | missing material | 348 | 7 | 8 | 16371 | 81 |
| 4 | after | 760 | 12 | 16 | 35521 | 93 |
| 4 | before | 760 | 12 | 16 | 35521 | 93 |
| 4 | missing material | 744 | 11 | 16 | 34785 | 93 |

All six pass ZIP CRC and 522 manifest member checks; 3340 bar occurrences, 156412 candidate IFC entity occurrences. Independent STEP subset parser checks reference integrity, nested placement composition, circular swept-solid geometry, IFC declared diameter/area/length, unique bar ID/GUID, storey containment, and source/project/host/candidate property correspondence. Absolute maximum start/end error 5.000476054443414e-13 m; maximum length error 3.552713678800501e-15 m; diameter error zero; area error 2.439454888092385e-19 m2. Fixed comparison threshold 1e-9; no change to product tolerances. Source IFC has zero reinforcing bars in every archive; receipt declares zero physical quantity and false adoption, approval, construction, and whole-building verification.

Six coherent-rehash negative archives rejected by the independent audit: wrong nominal diameter (+1 mm), old candidate IFC (source digest mismatch), QuantityEligible true, each in two/four-storey cases. Source archives unchanged. Raw output SHA256 983a373d6fa0e3406b60318a34d66477eb9e20ee616a8dc3f9aefaa395b36363 and negative output a4e7b8f19e7645ac98ada2559b4c7d30e1301ff78d5a776087efd09f2d9bb39b. Executed source Git blobs audit.py 986f9620db272e65064997eb2032124f98ee05d4 and negative.py 361fec375268e4412977d2cef795dae28f26a20f. Initial transcription omitted three terminal semicolons; restored and read back exact blob.

Limitations: independent emitted-format subset, not general STEP parsing or IFC schema validation; fixed archived fixtures only; no client BIM editing, print, professional acceptance, or signoff. IfcOpenShell and target client unavailable in local environment. No physical bar adoption, whole-building calculation, new product action, private project, or deployment. SCN-003/004/006/011 remain planned.
