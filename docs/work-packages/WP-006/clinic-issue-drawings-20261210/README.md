# Clinic issue locator drawings in the project BIM editor

The reported failure in baseline.json was reproduced against the actual saved file with 24 selected electrical reference objects. The previous drawing generator indexed host objects only. The source-model positions and issue selections in the BIM document were intact.

In the BIM coordination view, “下载构件定位图” downloads the current issue's A3 SVG, millimetre DXF, numbered HTML register, and machine-readable index with file digests. A locator projects every selected mesh onto world XY using the source model's saved transform. An explicit selection can include native and reference objects, more than one storey or model, a hidden reference, or objects sharing XY positions. A missing mesh prevents an incomplete issue export. The register contains the number, label, original IFC GUID and STEP identifier. Every DXF issue primitive records the saved project revision, issue ID and modification timestamp. The index binds the source SHA-256 and placement, platform project, BIM document and its saved version. A normal storey plan applies the storey's elevation range when explicitly selecting references. The revised clinic has 11 of the 24 objects in the host first-storey plan; the issue locator includes all 24.

Both clinic documents were opened independently from their matching source archives in local Chromium. Revision A selected 25 objects and produced 100 projected lines. Revision B selected 24 objects and produced 96 lines. Both printed as single landscape A3 PDFs at 1:300. Each document came from a separate test browser restore; the BIM project ID and original clinic dossier identity are stable, and the browser-local platform binding refers to the restored copy.

IfcOpenShell/OpenCASCADE read the original IFC by GUID then computed the actual edges. The independent check compares the complete projected edge set in both directions against DXF model-space lines and the SVG paper coordinates. It verifies HTML register entries, plane projections, DXF audit, all object numbers and PDF dimensions, and checks for colliding printed numbers. For overlapping plan positions, labels use separate paper cells and leaders. All 24 common object projections retained their endpoints. See independent.json for measured maximum differences.

Run the replay in a checkout with the project dependencies. The browser and Python tools use Playwright, Chromium, IfcOpenShell, NumPy, ezdxf, PyMuPDF and lxml. Supply the earlier public clinic QA inputs. The final handoff contains pre-exported sheets and the complete source package for independent verification.

```sh
PLAYWRIGHT_MODULE="$playwright_module" node browser.mjs "$repo" "$original_clinic" "$bcf_revision" "$output"
python verify.py "$output" "$bcf_revision"
```

BSI (2020) “Medical-Dental Test Files,” buildingSMART International. The source building was redacted and the consultant disciplines were simulated. The QA B model reclassifies one device without changing its geometry. Its class, the comments, the issue selection and these sheets are QA derivatives. All 25 original classifications remain pending professional disposition. The sheets are coordination locators, with construction documents and project signatures outstanding. [Source originals](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce/IFC%202.3.0.1%20%28IFC%202x3%29/Medical-Dental%20Clinic) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
