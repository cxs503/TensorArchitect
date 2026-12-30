# WP-016 indexed drawing font candidate preflight, 2026-12-31

Claim #54 comment 8237481224. Inspected main 7e10fe1dbd43acaf8d75218d1dbb2456f5e99195; #864 merged, its exact run 52849932014 still in progress at inspection. This is an independent receiving diagnostic, not a change to the shared DXF exporter or client font configuration.

Actual existing synthetic validation ZIP: artifact 18281041022 from run 52841274559; SHA256 3d747297bf34cecadd67b2a6ee95fb69345a023c09b3a699563d51e117058192, ZIP CRCs all verified and original archive SHA unchanged. This is historical generated artifact evidence, not a full current-main checkout. Two indexed output sets in the same synthetic archive, not two newly independent buildings. No private data or font binary is copied to the repository.

Runtime Python 3.13.5, ezdxf 1.4.4, fontTools 4.63.0. Actual script Git blob 43e5853c8f5d72cdc6239069cbbba0a92e6bc811, 5689 bytes. Explicit operator-provided JSON mapping, e.g. {"STANDARD":{"path":"/absolute/path/to/installed/font.ttc","face":2}}. Face is zero-based; standalone font must use 0. Paths are operator inputs, not product defaults. Source text and object identifiers are not printed. Checks each visible non-whitespace Unicode codepoint for cmap mapping and nonempty glyph outline bounds using the selected face, not merely a font-family name. Rejects unsupported modelspace types, nonempty paperspace and CAD text escapes rather than claiming broad coverage.

Run:
```sh
python scripts/project-acceptance/audit-indexed-drawing-fonts.py github-actions-artifact-18281041022.zip artifacts/bim-integrated mapping.json
python scripts/project-acceptance/audit-indexed-drawing-fonts.py github-actions-artifact-18281041022.zip artifacts/production-delivery/bim-and-coordination/model-and-coordination mapping.json
```

| Actual scope | Sheets | TEXT | CJK TEXT | Checked nonspace glyph occurrences | Missing candidate | Missing Latin-only |
|---|---:|---:|---:|---:|---:|---:|
| Integrated | 10 | 140 | 60 | 1450 | 0 | 740 |
| Production delivery | 6 | 60 | 48 | 950 | 0 | 504 |

Candidate local Noto Sans CJK SC, collection face 2 (actual name independently inspected), SHA256 b76b0433203017ca80401b2ee0dd69350349871c4b19d504c34dbdd80541690a: both exit 0. Distinct face-codepoints checked 129/109. DejaVu Sans standalone face 0 SHA256 57f73e11f51999432bf7ab22ce55b6f945d5eca1bf824404cfa9ec2e3718c84e: both exit 2. Empty mapping: 140/60 unmapped, both exit 2. Invalid collection face 999: actual TTLibFileIsCollectionError, exit 1. Independently mutated copy of integrated archive with one real added MTEXT entity: unsupported_sheets=1, exit 2 despite complete candidate coverage for existing TEXT. These are actual DXF reads and glyph-outline calculations. No mock or target-client success inferred. Source DXF font declarations remain unchanged (legacy txt); candidate font coverage is not proof of CAD support for TTC, SHX substitution, glyph layout, font rendering, dimensions, plot settings or printing. Output receipt deliberately leaves target_client_verified, font_rendering_verified and physical_print_verified false. See ezdxf style documentation https://ezdxf.readthedocs.io/en/stable/tables/style_table_entry.html for client dependency and non-embedded fonts.

No production algorithm/UI change. Integration owner must decide generic client-specific font configuration and link the preflight receipt to the actual current delivery, not mark a signature or accepting client from the report. No full current-tree test or exact CI yet; root shared registration remains owner scope. Direct Git DNS failed; normal authorized connector used. No merge/deployment; SCN-003/004/006/011 remain open.
