# WP-016 strict readback preview diagnostic — 2027-01-01

REQ-027/028/029, SCN-006. Claims #54 comments 8264273193 and 8264336145. Current main at claim 611c363d40a3a1ac65eba31f250f1a2df67efbd4; existing draft #908 head 9f771f59da42b8c5ef8cdb80ceb88ee1038dc549; exact prior run 53021655009 returned success for blender-bridge, independent-engineering, platform-plan, release-staging-policy, verify; publication skipped. Current main has one additional integration commit, three disjoint WP-006 files. No merge or deployment.

Actual new diagnostic scripts/project-acceptance/strict-dxf-preview-receipt.py, local git blob 0a081556d0c95ab564b863950a7bbcb027cddaee (3374 bytes), remote readback identical. Regression test-strict-dxf-preview-receipt.py blob a9c051d4fd3ce13a79e7dd50b8242dd5304f0fa2 (1820 bytes), remote readback identical.

## Actual test, limitations and method

Native git ls-remote failed DNS (128); prior four real WASM readback ZIPs were local-only and not available in this session. Do not claim a new native conversion, full repo checkout, or actual production defect repair. Reproduce the same strict parser failure with four independently generated synthetic R2018 DXFs: residential two closed space polylines and two Chinese area labels; office four polylines and four labels; each before/after width change of first space 4000 to 4500 mm. Units mm (INSUNITS 4); geometry and label values synthetic only. Use actual ezdxf 1.4.4 strict read and audit. No mock parser. Deliberately insert one whitespace-only group 310 in BLOCK_RECORD's AcDbBlockTableRecord subclass. Empty zero-character value alone is accepted by this parser, whereas a space, tab or invalid hex fails; initial zero-character test correctly refused unnecessary repair. LibreDWG upstream source src/dwg.spec BLOCK_HEADER DXF branch emits FIELD_BINARY(preview, preview_size, 310); optional preview, not geometry. This is a hypothesis for prior actual raw failures, not proof of exact bytes.

All four damaged copies failed strict read with Invalid binary data near line 1910. Derived outputs strictly opened 4/4, zero audit errors/fixes, 4/4 were byte-identical to their clean originals; modelspace counts 4/4/8/8, units 4. Thus no non-preview tags changed, including Chinese text, geometry, unrelated objects and units. Four negative checks per fixture (stale digest, clean original unnecessary repair, truncated tag, invalid empty preview in unrelated entity) rejected 16/16. Actual CLI on residential damaged file wrote a new exclusive output; cmp matched derived file. Attempt to write back onto raw file refused FileExistsError. Raw remains source of evidence and strict raw failure remains explicit.

Actual one CLI run raw SHA256 41668d66a2e66993484d2836d3a1adfd42b027a21e876c587b67ceece0ac5c8f, derived SHA256 9c248a05679d79ce0a3623d4f305654753e05a5222d278c46f44eef7724e5c45, removed code line 1909. DXF generation timestamps/IDs vary between runs; compare derived to its own clean original, not those example hashes.

## Integration handoff

From repo root with ezdxf 1.4.4 installed:
```sh
python scripts/project-acceptance/test-strict-dxf-preview-receipt.py
python scripts/project-acceptance/strict-dxf-preview-receipt.py RAW_READBACK.dxf EXPECTED_SHA256 NEW_DERIVED.dxf
```
For existing native production archive, extract raw readback/<stem>.dxf without rewriting, supply its immutable SHA256 from manifest/report (independently verify archive first), choose new destination. Outputs JSON receipt stdout (raw/derived digests, removed code lines, raw error, strict status, unit and object count). It intentionally refuses unnecessary repairs, unmatched SHA, out-of-scope corruption, audit fixes and non-R2018. Never replace raw readback or change original manifest, never upgrade worker/engineering/client receipt. Integration owner may use derived output for diagnostic only; still needs actual four original native conversion reruns and independent target client editing/reopening/printing. Native serializer owner must address raw format defect. Shared task registration not modified, no new UI. Four SCNs not closed. No actual project data, no IFC/client/print or approval. Exact new PR CI and root integration remain required; local isolated Python test does not equal complete CI.
