# WP-016 strict-to-strict budget revision receiving (2027-01-01)

Claim #54 comment 8280482231. Fixed main ebe9e71916b8c914cc87bb15f3c296f4640d39d5 and specialist parent 720efc05523082849540195b457170c84647d17c. Recovered publish artifact 18399470187, outer SHA256 866e4108d20b339ddf51dea9aff21b8ab2e6da9dd7d06de4cdcccc96e916f339, 10/10 publish byte counts and digests checked. Source/test originals match remote blobs. Integration root wrapper restored at blob 0091b32619d84cbf588d09902892f44ac06ee950, unchanged remotely.

Opt-in request sourceBindingVersion:2, projectId, currency, before/after revision, projectKey, projectSHA256, affectedObjectIds. Both reports must be strict v2, have distinct full-source pins and internally consistent external packet/row evidence. Evidence is not authenticated; only a review candidate. Existing legacy review behavior preserved. No shared contract or gate edits.

Actual Node22.16.0 / Python3.13.5 commands:
- node scripts/project-acceptance/test-combined-mapped-budget.mjs /tmp/ta54-fresh
- python scripts/project-acceptance/test-native-budget-revision-source.py /tmp/ta54-fresh
- node --test tests/project-delivery/native-cross-discipline-budget.test.mjs
- npm run plan:check; npm run plan:render -- --check

Fresh two/four-storey independent synthetic fixtures: real strict mapped old/new reports, 4/6 rows, 2/4 unaffected, one unpriced each, known subtotal deltas -390.61332607882094 / -524.61332607882174 CNY, totals null. Test wall thickness change -0.05 m and pipe length projection +2 m with explicit synthetic rates. Six new negatives per case: legacy before/after downgrade, wrong packet pin before/after, missing packet evidence before/after. Before repair 12/12 invalid accepted; after 12/12 rejected. Existing 8 source-pin negatives and legacy paired positives passed. Current registered wrapper 3/3 (11.619 s), including prior integrity/revision and producer replays. Planning gates passed locally. Actual changed file blobs expected 8d1ed6e56909593c2484b6697308104382351820 / 5a0ae04f4188c5fad8cef761a9da35e951e12599 / e72ff11e5dbfd9cfdca90c61008afaaff8cd5ebc.

No full exact local CI, whole-building drawing coverage, source authenticity or formal acceptance. Native Git DNS failed. Integration owner must set strict request from trusted frozen-stage source and verify original producer receipts and prices, run exact CI and handle merge/registration. No private material, merge or deployment.
