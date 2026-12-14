# Lincoln Park open goals and module development

A natural-language task for option B was created while the verified module library was empty. The built-in runner recorded the missing capability on that task. An external developer supplied a reviewed module for the original municipal geometry, named the requesting task and submitted alternatives for actual execution. The project service checked both tasks against the same dossier version. When the original B task resumed, the built-in planner selected that verified module. A second natural-language task independently selected the 1.50 m option.

The runner considers the registered checks for the same project, dossier, revision and original brief digest. For a verified module exposing one numeric input, the local model selects the asset and the value. If the model picks a value other than the one stated in the current instruction, the shortcut is rejected. The ordinary planner remains available for a different scope. Earlier trials selected the 2.40 m acceptance threshold in response to an A request for 1.50 m. The negative case is retained in the evidence bundle. The fix keeps the original brief, separates its digest-verified text from the current instruction, and compares the proposed input with the number actually requested.

The working scenario uses the two authentic municipal centerlines for Lincoln Park. At 1.50 m the width check fails. At 2.40 m it passes. Each task inherits the original inventory, within-site and width checks. Each also retains the existing site review and marks confirmation of the current instruction and reused requirements for human review. The actual output remains available in both cases. Neither the failed width nor the municipal zero-width attributes are replaced with field measurements.

The receipt links the original task, the module registration, the two model calls, each width and scene digest, the independent GEOS recalculation and the fresh browser archive. Identical SVG and OBJ downloads from the explicit run and the open-goal run share an archive entry, with a digest and both task references. Six project tasks are listed through the authorized service and the workbench.

## Reproduce

Use the dependencies and native model/runtime pins from the adjacent Lincoln Park Agent study. From the repository:

```sh
node docs/work-packages/WP-017/lincoln-park-agent-20261210/browser-study.mjs /path/to/dist /path/to/original-study /path/to/empty-output open-goal
python docs/work-packages/WP-017/lincoln-park-agent-20261210/check-received.py /path/to/original-study /path/to/empty-output
```

Both full open goals use the standard authenticated creation endpoint. Work is performed by a loopback model, SQLite and the project-scoped workerd executor. Formal deployment, site widths and professional approval remain outside this local acceptance record.
