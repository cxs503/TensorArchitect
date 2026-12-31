# Native BIM finish material delivery replay — 2026-12-31

WP-015/016; REQ-006/010/027/029; SCN-003/004/011 (not closed).
Fixed main: 94e95bc1ff9dd5f1ebac9ba7ac2bfbabfdb648aa. Issue #54 claim 8244777645.
Extend existing #884 native selected finish delivery with optional third argument
`{specification, wallSections}`, and fourth argument to receiving. Specification
uses existing reviewed-finish-material-input/v1 with exact projectId,
projectRevision, projectSHA256, optionsSHA256, sourceBindingsSHA256, explicit
schedule row indices, source/status and ordered layers (thickness in mm).
Wall cuts use explicit request ID, row index, local sM/zFromM/zToM (metres)
and source. Reuse the existing material schedule, reveal and wall section
builders. Include files and material input digest in the original receipt;
receiving regenerates all bytes. No argument retains the previous package.
No inferred materials, prices, installed quantities, approvals or full scope.

Actual execution: Node v22.16.0, `node scripts/project-acceptance/replay-authored-finish-delivery.mjs`, exit 0.
Two independent synthetic residential/office buildings, 2 floors, 4 rooms,
14 walls and 4 openings per building. Each original native package 65 files;
material package 75 before and 74 after window enlargement. 56 measured
rows, 3 explicit material entries, 53 missing entries retained. Per building
2 wall cuts before, 1 after; enlarged window invalidates upper-floor cut.
Lower-floor cut and DXF bytes unchanged, 500 mm length and 15.5 mm layers;
4 reveal sections unchanged, independently checked depth 100/120 mm.
One positive-area floor rate removed per building: selected total null,
known subtotal decreases by 604.80/1123.20 CNY, lower-floor rows unchanged.
Original window budget deltas -0.80/-1.12 CNY. All are synthetic rates.
Per building 3 legacy and 4 new refusal checks (old specification, old
material package, omitted material input, modified section DXF).
Receive exact replay passes including missing-rate package.
No new target client open/edit/print, complete construction detail or signing.

Native git DNS failed. Recovered #879 publish artifact 18300033183
SHA256 e5d7bfb9b4da958e8ced82a8373afb7e08e5d01af37afd99901ff081df16e56f;
10/10 publish SHA checks; 11 directly compared dependency blobs and #884
original source/test blobs match exact main. Scoped reconstruction only,
not a full checkout. Existing 65-file regression reran successfully.
New source blob 086998edaba97048a6f0e02dbf54077ad670d176 (5598 B);
test blob 0043d47e98eb018ab5e941add711e88cdde77d3c (8121 B).
No full root/planning CI locally. Integration owner must register material
input and file outputs in shared production/archive/catalogue, maintain
approval and complete exact CI. No private project, merge or deployment.

### Price-only input revision replay — 2026-12-31

Continued existing draft #888, fixed base `94e95bc1ff9dd5f1ebac9ba7ac2bfbabfdb648aa`, prior head `ab2c5c2eb73c760afbbc6b960224d1c1ab9544c2`. Actual Node 22.16.0 `node scripts/project-acceptance/replay-authored-finish-delivery.mjs` passed both residential and office fixtures. Increase only the selected upper-floor finish rate by 7.25 CNY/m², retaining model revision and geometry. Independent area-times-rate deltas 109.62 / 203.58 CNY match measured deltas within 1e-7 CNY; all 61 DXF/SVG files per fixture byte-identical, 56 row areas and source object IDs unchanged. Old material input and old issued package rejected (4 additional negatives total); rebound input and complete replay accepted. Initial assertion expected a specific options error message; actual existing refusal is Material specification revision mismatch; corrected the test assertion, not production validation. Original 14 negative tests still pass. Regression blob `95fe642a73cc97c6dc31067a2052aefdbd22beaf` (9627 bytes), source blob `086998edaba97048a6f0e02dbf54077ad670d176` unchanged. Recovered #879 publish artifact 18300033183 SHA256 e5d7bfb9b4da958e8ced82a8373afb7e08e5d01af37afd99901ff081df16e56f; ZIP CRC passed; ten direct dependency blobs and original source/test match precise prior head; not a full current checkout. Native Git DNS failed. No new professional design algorithm, shared registration, real project, target client, print or signing evidence.

Planning gate: #884 exact run 52898221818 and #888 original run 52905738780 failed platform-plan because REQ-006/010 do not belong to WP-015/016 and WP-015 lacked associated requirement. Corrected open #888 declaration to REQ-021/023/027/029/032 using fixed-base manifest; no planning thresholds changed. New exact full CI required; do not infer passed from edit or local replay. Historical #884 failure remains preserved.
