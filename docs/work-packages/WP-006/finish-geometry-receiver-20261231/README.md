# Independent finish geometry and rate replay — 2026-12-31

Refs #717 claim 8258844389. Scope: WP-006, REQ-029, SCN-003/006 (supporting SCN-004). Evidence-only on the five actual public synthetic stage archives produced for #902. No professional approval or full project budget. Fixed integration base 851da3f5289c723109b77a7e35ed0c1106d99f22. No private input or production/CI policy changes.

Actual local commands (Python, standard library only):
```sh
python audit.py TensorArchitect-PR902-frozen-stage-cost-20261231.zip result.json
python negative.py TensorArchitect-PR902-frozen-stage-cost-20261231.zip
```
Input archive SHA256: f7f14904d3527aee951e2e3cd18c02f9dc4697ec66993fdc7a50ae9c2178ad5c. Original archive unchanged. Scripts are the executed bytes: audit.py Git blob 578f8824696f0c2cd5938c09c12ae7a4103a5e8d, negative.py adbdbf2924ada9d51411eee665a1718af1025ef4. Both read back from remote and matched.

Reconstruct native authored room polygon area by Decimal shoelace, independently compute each edge length, check wall-axis length, subtract window geometry and skirting band from wall area, calculate reveal area from explicitly provided depths, and multiply quantities by the supplied source rates. Verify each emitted CSV row, room subtotal, selected subtotal, project/revision/expected SHA equality. No inferred rates. Scope intentionally rejects fixtures with holes, explicit exclusions, slabs, or more than one opening per wall; this is not a general-purpose geometry or archive security validator. It does not independently recompute the full model digest or all ZIP manifest hashes.

| Actual frozen archive | Rows | Known CNY | Missing price rows | Max area error m² |
|---|---:|---:|---:|---:|
| office-before | 68 | 40753.60 | 0 | 6e-15 |
| office-after | 68 | 40721.60 | 0 | 6e-15 |
| residential-before | 28 | 9486.40 | 0 | 1e-15 |
| residential-after | 28 | 9468.80 | 0 | 1e-15 |
| residential-missing-price | 28 | 8923.80 | 1 | 1e-15 |

Actual result: five archives, 220 row occurrences, threshold 1e-8 absolute for quantity and amount comparisons, zero failures. Office delta -32.00 CNY and residential delta -17.60 CNY, one changed room per pair; other rooms equal. Missing price retains unknown selected total. Construction archive has incomplete architecture, structure, hvac, electrical, low-voltage, fire and plumbing budgets for every fixture; never add selected finishes to an incomplete construction total.

Negative replay: wrong area, wrong rate, changed opening with stale quantity, mixed revision, and missing price presented as complete were all rejected (5/5). These are in-memory mutations, not external professional receiving or signoff.

Local evidence package SHA256 03dd949f6415c6d8cb5d079c75f1e32fad7791660d4a2af8a065afd61aa7e8dc; result.json d52bd61ee245071e22e77876d62006b563fa5bebb6d962ba913cb40a7c4a1c77; run.log b5134be00ef596744a21c1ad7ce2481feeec9365c35bf940ea3790cedee73f66; negative.log f86f1b229ba4883558cde941d5d30563c4b201ca80ab0ab5edb333e3d7c10979. Exact current PR CI required. 
