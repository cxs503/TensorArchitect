# WP-016 measured finish geometry receipt — 2026-12-28

Claim #54 comment 8142213360. Fixed observed main beff30bcef09eaa5afdbff12d548dca0c802ad49. #759 already merged; #767 owns separate integration revision delta tests.

Scope: read-only supplementary receiver for the existing selected-room finish archive. Existing source-index and DXF/SVG pair checks remain necessary. Given the production-result diagram, its declared source origin (m), paper origin (mm) and scale 1:N, independently compute each source line endpoint in paper mm as paperOrigin + (sourcePoint - sourceOrigin) * 1000/N. Compare ordered TA_GEOMETRY DXF endpoints with absolute 1e-6 mm tolerance; refuse unsupported circles/combined views, missing geometry, invalid scale, archive/source version mismatch. The geometry result and transform are internal archive data; this is not an independent BIM geometry reconstruction or a substitute for trusted current source bindings. No tables, dimensions, annotations or all-discipline completeness asserted by this supplementary check.

Actual local Python with ezdxf 1.4.4, using the two previously produced public synthetic office/warehouse archives from WP-015 (original bytes retained):
- office: SHA256 3e37934419e7e53022c7ab2b1d76ec121d73977d6c225b6cebc971a387b5b3c7; 14 diagram views, 120 source lines.
- warehouse: SHA256 ac7e054d9f138dbfa1657624226dac304e103f539963ecd316061d1bbad63631; 14 views, 120 lines.
- 8/8 negative checks: each archive had actual matching SVG/DXF line shift by 1 mm, omitted CAD line, changed scale, or stale input hash. Three mutations per archive rehashed member and archive digests. Original hashes unchanged.
- Run from scripts/project-acceptance with TA_GEOMETRY_ARCHIVES=/path/to/office.zip:/path/to/storage.zip python -m unittest -v test_finish_geometry_receipt (1 parameterized test, actual 0.164 s, both samples passed). CLI: python finish_geometry_receipt.py ARCHIVE --archive-sha SHA --project-sha SHA --input-sha SHA. In production obtain independent expected values from trusted current generation record; here the synthetic fixture association supplies project/input expected values.
- Source blob 3ca7eef27e2dd6c08bc66f14ab1e4f6bf95172ca (4613 B); test blob 5a1668d4040474ccaf8096092003543e05cafd90 (3521 B).

Native git DNS failure (Could not resolve host github.com); exact full-tree planning checks not executed locally. Integrator to register command and provide independently generated current archive fixtures. SCN-003/006 supplementary partial technical evidence, SCN-004 only stale input rejection, SCN-011 no new evidence. No residential/office paired actual change rerun, pipe change, DWG/IFC client, real project, formal receipt or signing. No merge, deployment or private project data.
