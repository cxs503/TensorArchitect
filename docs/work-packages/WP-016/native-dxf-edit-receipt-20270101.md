# WP-016 — Actual retained native readback DXF edit/save/reopen, 2027-01-01

REQ-027/028/029; SCN-006 remains open. Claim #54 comment 8266541232. Baseline main reported by #908: 1982719bd9d01bffcf0b876ee527223ce94256b7; previous specialist head 8157984ef9549a95e5a3728971f4fe120760101f, exact Actions 53038933598 five required jobs successful, publish skipped. New executable blob e5c04392fc2a15ce5ec0e399517578110c20088b (5123 bytes), previous receiver restored byte-identically (85767469524cd2ae94cd0689ce17517169031e8f). Native git DNS failed; no full checkout or local root planning/verify.

Input: retained public synthetic actual WASM output ZIP TensorArchitect-native-strict-synthetic-20270101.zip, 592618 bytes, SHA256 13c6093813a3ee82f76ea44c29fe587ac857f92270b33c1aa3ce599ad0ecf4c8, 24 entries, CRC all valid. No new WASM conversion. Use existing receiver to independently check original source, prepared DXF, actual DWG and readback digests and LINE/TEXT scope. Explicit request JSON identifies two modelspace handles and old/new values; coordinates in mm. The fixture edits the last review annotation by appending Chinese text " · 编辑验证" and moves the first LINE endpoint +50 mm in x. This is an isolated edit probe, not an approved geometry or model revision. No DXF-to-BIM adoption, no native DWG editing, no external CAD GUI or printing.

Actual results (ezdxf programmatic open, modify, save, independent file reopen with audit; per-handle supported attributes and existing whole-document signature):
| Variant | Entities | Edited | Unchanged | Negative checks | Edited SHA256 |
|---|---:|---:|---:|---:|---|
| residential-before | 1672 | 2 | 1670 | 5/5 | 31a235a2e8addfd267a83efa5dd56454479c62c7820d9a3eb21279c687054da3 |
| residential-after | 1675 | 2 | 1673 | 5/5 | 1af50eb1e4d71a4408d082e1a053773732b5abc9c76390cf27a44ba03ba4982c |
| office-before | 2669 | 2 | 2667 | 5/5 | c3d2281844787198bd7cb34553cbc454414dc5713018934086648293c3e28070 |
| office-after | 2672 | 2 | 2670 | 5/5 | 5511161af551a5b459fb4b988277fa408d7c50d4caf1fd1d2eee9e6fc2b4f4f7 |

8688 entities, 8680 unchanged in these edits, eight edited. All four saved files reopened strictly, no audit repairs; original files and receipt unchanged. Negatives per variant: wrong source digest, wrong readback digest, nonexistent TEXT handle, wrong old line endpoint, wrong old annotation. All refused without generating output. Initial serial run timed out; early validation of expected hashes and selected object values before full receiver and independent concurrent variants completed 4/4. No weakening of positive receiving checks. Limits: supported modelspace LINE/TEXT attributes only, not comprehensive CAD semantics or paper space, no target-client proof. Candidate output does not supersede source BIM or approved files.

Reproduce from extracted verified archive and retained per-variant request JSON:
```sh
python scripts/project-acceptance/replay-native-dxf-edit-receipt.py DIR EXPECTED_SOURCE_SHA256 EXPECTED_READBACK_SHA256 REQUEST.json NEW_EDITED.dxf
```
Compute expected digests from independently pinned original archive (not candidate input). Request schema: {"text":{"handle":"<TEXT handle>","old":"<original text>","new":"<new text>"},"line":{"handle":"<LINE handle>","oldEndMM":[x,y,z],"newEndMM":[x,y,z]}}. The production caller must obtain handles and old values from the verified input and treat the candidate as review-only, not confirmed project objects. Actual test used ezdxf.readfile on each original, selected last TEXT / first LINE, and independently invoked edit() five times with one changed invalid input per case. Output archive contains four actual saved DXFs, four request JSONs, four result JSONs and four execution logs; 135793 bytes, 16 entries CRC verified, SHA256 91424dad4772801813f9fe2b407ebde01e652536744a1f42446f8de97bf10b24. Persisted to user Library; no private project data or binary in Git. Shared registration, exact CI, actual target CAD/BIM edit/save/reopen and print remain integration gates. No merge/deploy or signoff.
