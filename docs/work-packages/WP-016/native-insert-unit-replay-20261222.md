# Native INSERT unit and direction replay — 2026-12-22

WP-007/016; REQ-003/004/006/028/029; SCN-003/006. #54. Exact source baseline `af5e01772175c92bef6433a75d51085dbf2b9b3c`. #596 merged as `2438ad15e065aee0a38cfd93569f06474193946c`; PR run 50932020807 five required jobs successful, including test_explicit_insert_offsets_and_revision and 253 Python tests. Merge-push run 50940641762 canceled; newer main push run 50940714441 initially queued. No new production algorithm or shared contract.

## Executed independent native fixture replay

Local exact copy of the current native INSERT reader (`git hash-object` matched blob `191e9e6a942431f839017198f194a76243c42f24`) and extracted `offset` function from merged metering reader blob `a05323204a25af19a3a9c222d9195769466000af` executed on six independent synthetic A/B native DXF pairs (12 files). Each combines 37-degree rotation, nonzero block origin, nonuniform scale, one of mm/cm/m, optional negative x scale, and isolated width and insertion edits. Analytical rotation of known fixture coordinates, independent Shapely polygon areas after native readback, and reversed directed reference were the oracles. 408 scalar/boolean assertions passed; maximum discrepancy 3.108624468950438e-14 across numeric m/m2 comparisons (not survey precision). Old source hash rejected on all revised inputs, original bytes unchanged.

| Result | A | B |
| --- | ---: | ---: |
| Signed offset from forward wall reference (m) | 0.18 | 0.26 |
| Projected overlap (m) | 0.8 | 1.2 |
| Reverse directed wall offset (m) | -0.18 | -0.26 |
| Candidate inner area (m2) | 6 | 6 |
| Candidate return area (m2) | 6.24 | 6.24 |
| Independent symmetric difference (m2) | 0.24 | 0.24 |

A non-overlapping column witness stays unresolved; candidate roles are explicit and do not establish semantic ownership. An offset sign depends on reference direction; consumers must preserve reference endpoints, source hash, level/frame and selected native handle path. Neither candidate area nor gap is quantity/engineering approval.

## Full gate regression

The existing `tests/project-acceptance/test_dxf_native_metering.py` now contains `test_rotated_reflected_insert_units_and_isolated_edit`. It reproduces these synthetic pairs using the complete current metering gate, adds forward and reverse mixed references, source lineage, label/adjacent evidence, independent geometric difference, unchanged unrelated direct relation and original-source hash checks.

```sh
python -m unittest discover -s tests/project-acceptance -p test_dxf_native_metering.py -v
npm run plan:check
npm run plan:render -- --check
```

The full amended test and planning commands were not executed locally in this run: native Git DNS resolution failed and the full source tree was not recovered. The 408 executed checks above concern the actual pinned INSERT reader and extracted offset kernel, not a complete metering gate or whole repository. Require exact-source CI; no thresholds changed. If CI reveals a real difference/coordinate failure, retain it and resolve the root cause. Integration owner controls merge, registration, real-project replay, native DWG/IFC/font/print and formal receiving. No private input, deployment or project acceptance.
