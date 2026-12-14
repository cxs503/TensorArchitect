# Receiving a source IFC revision in one reviewed project document

An open clinic issue referenced 25 equipment records. Before this change the existing references prevented removal of the source model, the existing command rejected replacement under a different model ID, and saving both distributed registers exceeded the 32 MiB portable document limit. The three exact errors are in baseline.json.

From the reference card choose “换入新版 IFC”. The preview counts common, added and removed original GUIDs, changes of class and affected issue or host references. An edit invalidates the pending preview. Applying it preserves the source placement and visibility, the reviewer's comments and the issue's modification time. The file's actual new SHA and new STEP identities identify the replacement. Historical conversion properties still refer to their original inputs. Rebar host links and issues are rebound using original IFC GUIDs. An unresolved live link or a different IfcProject GUID rejects the change. An identical source produces no model revision. A previously scoped import can carry its selected geometry forward to surviving GUIDs. Both input files still live in the intake archive and the document library retains separately recoverable immutable versions.

The clinic software fixture changes one source class and STEP ID, preserving its GUID and physical geometry. The complete electrical register has 2,389 original GUIDs. In one browser-local project and BIM document, model revisions 4, 5 and 6 contain 25 original objects, 25 rebound objects, then 24 after a newer simulated BCF opinion. Replaying the old BCF did not alter the saved revision. The two COBie stages were recalculated against both explicit five-IFC selections within the very same issue-9 source dossier. Each 5,071-row sheet gained one exact-class match. The browser's three downloaded drawing packages and single-page A3 prints were reopened and compared with the source geometry and selections.

The local library saved document versions 2, 3 and 4. Its historical restore mechanism creates a new model revision. Restoring the earlier content produced model revision 7, and restoring the final content produced model revision 8. All other fields matched their corresponding historical projects. The actual saved JSON digests for document versions 2 and 3 matched those downloaded from the BIM editor. A source-transition receipt remains available on reload. If a portable document is opened in a new library, it retains source correspondence; the local version pair is populated only when both matching historical snapshots are available.

## Reproduction

Use the prior published-clinic test inputs prepared under WP-007 and WP-006. Start a new output directory. The browser test uses a loopback static server, Chromium, and Playwright. The self-contained handoff also contains the full data and reader code for the independent command below. Python requires IfcOpenShell, NumPy, openpyxl, ezdxf, PyMuPDF and lxml.

```sh
PLAYWRIGHT_MODULE="$playwright_module" node browser.mjs "$repo" "$original_clinic" "$revision_fixture" "$output"
python verify.py "$unpacked_handoff"
```

The independent reader reruns both COBie reports from the same original archive, validates three BCF ZIPs against the official XML schemas, reconstructs every selected line from IFC geometry, verifies each saved document hash, and compares restored historical contents. See independent.json for measured values. Two automated regressions cover rebar and issue links, storage round trip, a changed mesh with retained model placement, wrong project identity, vanished links and scoped geometry deletion.

BSI (2020) “Medical-Dental Test Files,” buildingSMART International, CC BY 4.0. The public building is redacted and the consultant models simulate disciplines. The revised classification, opinion, section of issue references, drawings and software receipts are QA derivatives. The original 25 discrepancies still require professional disposition. The index and receipt record engineering approval as false. [Source originals](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce/IFC%202.3.0.1%20%28IFC%202x3%29/Medical-Dental%20Clinic) · [License](https://creativecommons.org/licenses/by/4.0/)
