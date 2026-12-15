Public synthetic historical #320, not approved for construction.
Source and original run evidence: GitHub draft PR #351.
Run: python audit.py minimal-public-input.zip replay
Requires Python 3.13.5 and NumPy 2.3.5 (tested). The minimal input archive contains byte-identical original project, analysis model, manifest and IFC, not the complete historical delivery. Replayed report is identical to original except source archive SHA256.
edit-probe.ifc is a deliberately changed, invalidated test copy, not a design. Only the declared rectangular beam/column STEP subset was checked, not full IFC schema, application-level receiving, structural safety or professional acceptance.
Original external receiver attempt: python -m pip install ifcopenshell --disable-pip-version-check --retries 0 --timeout 8; exit 1: No matching distribution found for ifcopenshell. No workaround used.
