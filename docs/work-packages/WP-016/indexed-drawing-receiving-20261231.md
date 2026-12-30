# Indexed drawing receiving audit (2026-12-31)

WP-016, WP-018; REQ-024/027/029; SCN-003/006/011. Claim #54 comment 8236089790.
Baseline cb20847730dae171c2dffd951adaaf2648e050f7. Independent audit of the existing public synthetic integrated acceptance outputs only; no private project inputs, identifiers, drawing text or geometry are reproduced here.

## Actual execution

From main run 52841274559 download TensorArchitect-validation artifact 18281041022. ZIP CRC check passed. With Python and ezdxf 1.4.4, run:

```sh
python scripts/project-acceptance/audit-indexed-drawing-receiving.py github-actions-artifact-18281041022.zip artifacts/bim-integrated
```

The audit reads actual indexed SVG and DXF bytes, verifies landscape A3 420 x 297 mm viewBox and modelspace units, checks declared scale and compares sorted per-layer non-dimension line lengths multiplied by the declared scale against independent ezdxf lengths. Tolerance 0.001 mm. It does not prove line-by-line identity, positions, full entity coverage, dimension label correctness, plot margins or actual print calibration. TA_DIM and non-LINE entities are excluded from the length comparison.

Actual results: 10/10 indexed pairs passed, seven 1:100 and three 1:150; 12169 geometry lines matched by layer and length; maximum absolute modelspace length discrepancy 0.000011232918211590004 mm. All 10 DXFs use legacy STANDARD font txt with no bigfont on at least one CJK TEXT entity; 60 CJK TEXT entities total. This is a concrete font-dependency risk, not proof that a specific receiving client fails rendering. No target-client glyph, physical printing or DWG/IFC reception performed. Negative tests on isolated ZIP copies: changing only SVG data-scale, paper width, or one model-geometry line endpoint each raised the respective mismatch (3/3); original archive unchanged.

## CI and handoff

#862 merged; exact head 03e9f09fa00860f2aca99426924b199d47e8ba07 run 52840540949 five required jobs succeeded. #861 merged. Current main validation artifact TAP 3537 pass / 1 fail, sole failure unregistered plumbing/room-mep-coverage.test.mjs, existing #863 handles root registration; subsequent main run 52847665164 cancelled. Do not modify another specialist scope or the root registration. Generic exporter font policy and target-client font/plot settings require integration owner coordination; do not hardcode a font installed only locally. Native Git DNS failed; this audit consumes the verified CI output archive, not a full source checkout. No production code changed, no deployment, no approval, no new user action, no formal SCN closure. Root CI and actual project acceptance remain separate.
