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
