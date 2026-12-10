# Receiving revised BCF issues on the published clinic

WP-006, WP-008 and WP-016. The original clinic coordination topic selects 25 electrical objects with unique IFC GUIDs and differing classes in each COBie workbook. In the previous private integration, importing its old BCF into an edited copy reset the issue to open and removed the saved comment, with zero diagnostics. The before and after values are recorded in baseline.json.

The QA revision changes the class of GUID `3mlsJvN5541AmnAA2SD4t5` from IfcBuildingElementProxy to IfcFlowTerminal. Its placement, representation and 15 incoming IFC object references are preserved. IfcOpenShell and OpenCASCADE calculated identical arrays of eight world vertices and twelve triangles. The other 2,388 products in the electrical model kept their GUIDs, STEP identifiers and classes. A single archive contains both electrical revisions, the four other discipline models and two issued COBie sheets. The exact-class match count changed from 2,828 to 2,829 on each sheet. Each has 24 remaining class conflicts, 1,038 absent valid identifiers and 1,180 invalid or missing identifiers.

| Received file | Saved outcome |
| --- | --- |
| Original electrical topic | 25 GUIDs resolved against the revised model. A local receiving comment was then entered in the UI. |
| Revised topic, optional vendor label removed | Existing topic updated to 24 GUIDs. Both the local note and the incoming QA note were preserved. |
| Original topic again | Its earlier fields were reported and the saved project revision stayed the same. |
| Revised topic again | Exact replay preserved the file and project revision. |
| An earlier peer copy with one extra comment | One comment appended under its own UUID. The newer status, viewpoint and selection were retained. |
| A simultaneous second version using the same comment UUID | Both conflicts were reported. After reload, the saved inquiry still had 24 references, three comments and an in-progress status. |

Five distinct BCF ZIPs, including the final export, were read independently. All 20 XML members validated against the pinned buildingSMART BCF 2.1 schemas. The six UI receipts bind the file, digest, project, document, saved revision, topic UUID, decisions and conflicts. The local save revision and BIM model revision have separate counters. The software QA timestamps and role names are simulated. The external electrical issue is still open for professional review of all 25 original conflicts. A commissioned change order, same-version drawings and signed professional receipt are outstanding.

## Replay

Use the original clinic deliverable from WP-007 (clinic-federated-cobie-20261210) as the first directory, the complete checkout as the repository, and a new output directory. The browser script uses Chromium with a local HTTP server, Playwright, and the Python reader in the checkout. Run the following in Bash with the paths for the installed tools and the schema directory.

```sh
python revise-ifc.py "$first" "$out"
PLAYWRIGHT_MODULE="$playwright_module" PYTHON="$python" node cycle.mjs "$repo" "$first" "$out"
cp "$first/component-review.json" "$out/review-A.json"
cp "$first/electrical-class.bcfzip" "$out/"
python verify.py "$out" "$repo/tests/fixtures/bcf-2.1"
```

Use normal Python execution with assertions enabled, IfcOpenShell, NumPy, openpyxl and lxml. The handoff ZIP also contains every input needed to run the independent readback directly. The cross-check reconstructs both stages from the original spreadsheets and model objects, compares the revised mesh, and traces the final issue and all receipts. See independent.json and browser.json for the captured results.

BSI (2020) “Medical-Dental Test Files,” buildingSMART International, CC BY 4.0. The published building is redacted. The consultant discipline models simulate a project team. The QA classification change, comments, reports and receipts are derivatives for testing. [Source originals](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce/IFC%202.3.0.1%20%28IFC%202x3%29/Medical-Dental%20Clinic) · [License](https://creativecommons.org/licenses/by/4.0/) · [BCF schema provenance](../../../../tests/fixtures/bcf-2.1/README.md)
