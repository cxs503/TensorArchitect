# Lincoln Park project-backed Agent tasks

This study starts from the received Seattle Parks and Recreation dossier for park object 209484 and municipal trails 60 and 1456. The GIS snapshot at r7 supplies the geometry. The brief for this run comes from the same dossier at r21. Its SHA-256 and both the browser project ID and dossier ID travel with every task, versioned report and local task history entry. The hash identifies the original brief even when the designer edits their request. Selecting an independent example clears that link.

## Recalculation and receipt

A Qwen2.5-1.5B-Instruct GGUF running in llama.cpp checked the scoped module library. With an empty library it selected no module. After registration it selected the newly verified project module and supplied 2.40 m. The real service registered externally developed project code that binds the earlier reviewed width generator to the two surveyed centerlines. The same input was executed twice and the registration includes four distinct validation cases. All geometry ran in the local reviewed-source workerd adapter. The API retained four tasks in SQLite, including both width options and the model-selected execution. A direct execution at 1.50 m retains the failed check and the unchanged module and input.

| Option | Width | Centerline length × design width | Width check | Other open checks |
| --- | ---: | ---: | --- | --- |
| A | 1.50 m | 422.815700 m² | Failed | Two |
| B | 2.40 m | 676.505120 m² | Passed | Two |

The modeled strips follow 281.877134 m of municipal centerlines. Independent GEOS checks used both original ArcGIS query results, all 49 centerline vertices and the 63-vertex boundary. Both municipal width attributes are zero. Site measurement, accessibility, engineering approval and owner receipt remain open.

The actual task history in the original project showed all four tasks. The detailed A report retained the r21 link and failed check. The archive then advanced to r36. A fresh Chromium project library restored 34 files and one existing review. All 15 added artifacts were downloaded again and compared byte for byte. The history service used an authorized local process with file-backed SQLite. The browser archive includes reports and geometry that can be reopened without this service.

## Reproducing the checks

The evidence ZIP includes the original study folder, the reviewed host scripts, the database, exported receipt, both width options, raw model requests and responses when returned, failed attempts and the received project archive. The model and runtime pins and checksums are in `sources.json`. Supply the pinned model to a loopback llama.cpp server listening on port 18746. The browser exercise uses Node 24, Chromium, Playwright and the repository's locked workerd. Set `PLAYWRIGHT_MODULE` to the installed Playwright module path if it is outside the project.

From this directory, with PATH containing the project's Node runtime, use an empty output directory for each independent run.

```sh
node browser-study.mjs /path/to/repo/dist /path/to/original-study /path/to/output
python check-received.py /path/to/original-study /path/to/output
node full-plan-study.mjs /path/to/output /path/to/original-study /path/to/full-planner-run
```

The Python geometry checker needs Shapely. It reads the files re-downloaded by the second browser. The complete built-in planner and the smaller external module-selection request have separate transcripts and outcomes in the evidence ZIP. The public Worker release and the project's professional handover are evaluated separately.

## Full planner result

The first empty-library attempt consumed 8,381 input tokens, drifted into a staircase, and exhausted 1,800 output tokens. Sending the complete catalog with an existing park module exceeded a 240-second deadline. In the dossier-backed planner, all 93 tool identifiers stayed available and eight relevant descriptions were expanded. The municipal GIS importer ranked first. The reduced-context attempt understood the park and its widths, then repeated an assumption until the output limit. After adjusting local sampling, both planning attempts returned complete outer JSON and recovered the 2.40 m input, but left the inner check definition and the selected module ID empty. The runner rejected the plans and did not execute them. The selectable real module was executed via the external Agent API and independently verified. The full open-goal scenario stays planned.
