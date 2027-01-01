# WP-016 full-source budget revision receiver — 2027-01-01

Claim #54 comment 8279501871. Base main ebe9e71916b8c914cc87bb15f3c296f4640d39d5; parent f44f4a7e66d0d72e4002028e8f35ed506a33b98e. REQ-027/028/029, SCN-003/004/011. Preserve integration owner's existing root registrations.

The existing Python receiver compared only revision and geometry key, ignoring trusted full project SHA pins even for the combined native/mapped reports. Require both full pins when either report or binding declares projectSHA256. Legacy reports without full SHA remain review-only. This checks caller-supplied pins, not authenticity or engineering approval. Forward revision and changed geometry-key rules remain unchanged.

Reproduce on a repository checkout with existing dependencies:
```sh
node scripts/project-acceptance/test-combined-mapped-budget.mjs /tmp/ta-combined
python scripts/project-acceptance/test-native-budget-revision-source.py /tmp/ta-combined
```

Local execution used retained actual synthetic JSON outputs of that Node replay from the prior round, not a fresh Node/solver run. Parent Python blob 21f5492fb2e1b7c3292927731d68e2af3efcf85d matched retained bytes. Before: 0/8 invalid inputs rejected; after: 8/8 rejected (same revision/key but other full source, absent before pin, absent after pin, incorrect full pin, for each residential 2-storey and office 4-storey). Actual positive deltas -390.61332607882094 and -524.61332607882174 CNY, 2 and 4 unchanged rows, two changed rows each; total remains unknown. The positive pairs use retained legacy combined before report (which carries full SHA) and strict mapped after report. No strict-to-strict full forward replay claim. The existing 16 integrity and 24 revision negatives plus two legacy positive pairs also passed. The source-only alternate report has identical rows and differs in source SHA; tested as stale relative to the trusted target binding.

Source blob 056af97c6fa396d71014cd467b3b65528ca90044 (9902 bytes); test blob e76b99944983272e6ff8d5f7438b14df0fbb7df3 (2100 bytes). Git DNS failed; no full local CI. Integration owner must register this receiver regression and supply trustworthy pins from existing frozen production stage. No shared source changes, real project, complete drawings, client acceptance, merge, deployment or approval.
