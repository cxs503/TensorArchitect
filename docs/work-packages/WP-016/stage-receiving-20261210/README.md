# Receiving a frozen project stage delivery

WP-004, WP-006, WP-008 and WP-016. REQ-008, REQ-026, REQ-027, REQ-028 and REQ-029. Scoped software evidence for SCN-003, SCN-006 and SCN-017. Only explicitly generated project stage archives with a frozen baseline are eligible.

The existing production export screen reports the SHA-256 of the ZIP it actually generated. With this change, a separate receiving browser can open an original project ZIP, supply that hash, and download a technical receipt. Without an independently supplied hash it reports internal consistency only. Receipt generation leaves the receiving library untouched. Selecting another file or editing the digest clears the previous result. The receiver compares the file inventories and bytes, recomputes the normalized production workspace, input and result digests, reads the actual calculation-book input mark, SVG metadata and DXF title-block input mark, and checks archived model and review links. File digests cover the entire DXF. The title block stores the first 20 hexadecimal characters of the task input digest. The validator does not execute received HTML, issue a professional signature or recalculate every engineering engine.

Two newly issued synthetic room packages used the same archived host model and 6 × 4 m space. The floor-finish offset changed from 50 to 110 mm with a ceiling at 2.80 m and required clearance of 2.70 m. A fresh browser received both sender-displayed digests. The second archive kept its requires-correction result. Independent IFC and DXF readings measured clearances of 2.75 and 2.69 m. The selected floor/ceiling subtotal was CNY 4,060 in both. The same receiver reopened twelve existing synthetic stage packages, nine of which predate review records in the delivery index. Their reports retain the original opinions. Checked-in browser and independent records represent the initial run. IDs, timestamps, and archive digests are generated afresh on a repeat.

For replay, obtain room-input.json (the design-production.json from the original room-before archive) and the twelve archived stage packages and sources.json supplied in the accompanying technical handoff. Node 24 and Playwright with Chromium run the two-context check. Python with ezdxf and IfcOpenShell reads back the actual package files. The distributed evidence includes the original inputs and downloaded receipts.

```sh
node docs/work-packages/WP-016/stage-receiving-20261210/browser.mjs room-input.json historical fresh-output
python docs/work-packages/WP-016/stage-receiving-20261210/readback.py fresh-output historical
node --test --test-isolation=none tests/project-delivery-baseline.test.mjs
```

The first two fresh digests are recorded in the sender browser before opening the receiver. Historical package comparisons use reference digests of the archived test fixtures. The test set contains synthetic inputs and has no commissioning party's signature or delivery approval.
