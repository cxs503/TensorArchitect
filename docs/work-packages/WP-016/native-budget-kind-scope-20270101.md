# WP-016 native budget kind-aware scope — 2027-01-01

Claim #54 comment 8272623402. Fixed main 934084c31cbde508429ead8bffef79448952f71a, branch parent 7eda77a04e234dabe6c4f95a6e9ea75950c39595. The existing collector erroneously treated material and labour with the same object/scope as conflicting duplicates. Match canonical construction-cost identity (objectId, kind, scopeCode), retain exact same-kind duplicate reconciliation, source and price conflicts and stale rejection. scopeIdentityVersion:2 distinguishes the changed derived identifiers; regenerate prior ledger reports rather than combining v1/v2 identities. No shared source or release change.

Actual Node 22.16.0: before fix exit 1 "conflicting duplicate scope"; after exit 0. Reproduce node scripts/project-acceptance/test-native-budget-kind-scope.mjs /tmp/native-budget-kind. Inputs: distinct 2/4-level synthetic project models, one wall material/labour, slab or roof native geometry quantity, and room floor-finish area per floor; explicit CNY synthetic unit rates only, geometry in m, m2, m3, wall thickness change -0.05 m. Scope is selected rows, not actual structure solver output, installed finish specification or complete bill. Both fixtures use existing model generator, distinct dimensions and use labels, not independent real designs.

| Fixture | Objects | Unique rows | Duplicates | Changed | Unchanged | Unpriced | Known subtotal before/after CNY | Negative checks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| Residential 2 levels | 6 | 8 | 2 | 2 | 6 | 1 | 38189.28 / 37586.44 | 6 |
| Office 4 levels | 12 | 16 | 2 | 2 | 14 | 1 | 125948.16 / 125157.72 | 6 |

Wall net volume and change independently checked from length, height, openings and thickness; room floor area from width times depth; unaffected row quantities and prices identical, reordered packets identical; source model immutable. CSV uses current main export fields. Both total costs null. Output two JSON and two CSV files. No engineering approval, production integration or actual client receipt.

Restored publish artifact 18368052461: outer/inner CRC OK, 10/10 manifest digests. Reconstructed current shared cost source from existing main changes locally, exact blob f54549282e417fd345bc0973d1ad6c60cfea9720 and seven directly imported geometry/lifecycle sources checked against main. Old collector local blob 9914c06634b304c3eedfa15f60d0c7e737faae34; changed source local blob 633397b5f248f610df8119755d5972efd0de00c6 and test 0c50978d100aec47fdb270fc0648cbf24463ef01. Native Git DNS unavailable, scoped execution not complete root CI. Full joint MEP replay requires owner-approved #920, root registration and exact CI; no merge/deploy. SCN-003/004/006/011 remain unaccepted.
