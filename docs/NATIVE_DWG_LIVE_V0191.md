# Native DWG production acceptance — 0.19.1

On 2026-12-08 at 21:32 China Standard Time, the deployed production page converted and downloaded all **59 public synthetic drawings** as real R2018 DWG files. Independent native LibreDWG decoding and ezdxf comparison passed for every downloaded file.

This is a record of the exact deployed release below. It does not assert that later deployments, arbitrary CAD files, or actual construction projects have passed the same checks.

## Release and runtime identity

| Item | Observed value |
| --- | --- |
| Production page | https://tensorarchitect.cxs503.workers.dev/native-dwg.html |
| Application version | `0.19.1` |
| Deployed source revision | `f32f436102e7b1f36b9d7018db8441ff152d3077` |
| Release ID | `bd9d5ff5-b5c4-4db8-98db-1399bc6ef55d` |
| Source content SHA256 | `a2c336da32109520591ac25a4a6818ebaa2e073feb8030053453f04341eed0bb` |
| Worker kernel SHA256 | `60c41991c518c22c02af9375bc3cb83fd4ed9183bef18946d37c546e79464c4e` |
| Native runtime source commit | `7e8ca3f6ac3eba20d012a291a812ec2bfb353156` |
| Runtime ZIP SHA256 | `0dec9dc63b63f375d0208bc657a7875290f24e0631be1c40cf67e0ec1609d262` |
| Browser | Chromium `141.0.7390.0` |
| Independent reader | LibreDWG `0.15` |
| Reader SHA256 | `f31481f1f85707fa2b7aed482019f4b74588fdbc912e3796993ab36cafc25bd7` |

The browser checked both static `/build-info.json` and `/api/agent/status` under `release` before and after conversion. The source revision, release ID and version stayed unchanged. All five deployed native runtime assets — JavaScript, WASM, provenance, GPL text and corresponding source ZIP — matched the validated length and SHA256 pin.

The [structured acceptance record](validation/native-dwg-live-v0191.json) contains the actual release identity, all 21 browser gates, five asset hashes, 59 per-drawing hashes and native check counts.

## Actual production inputs and outputs

The test imported the **deployed** `/core/design-production.js` in the production browser and fetched the deployed public `/examples/design-production-workspace.json`. It invoked `createProductionDelivery` locally and downloaded the resulting 58-sheet production ZIP. This ZIP was then selected through the native DWG page's actual file input. No local copy of the production generator was substituted.

A separate public four-entity example exercised LINE, CIRCLE, Chinese TEXT and a closed LWPOLYLINE. The page converted this example and all 58 indexed production drawings, then downloaded their actual output archives.

| Actual browser download | Bytes | SHA256 |
| --- | ---: | --- |
| Public 58-sheet production input ZIP | 14,209,304 | `db2f1b3ef53bca8a8ff7621d8f1f1eb8e563e2ba012ba9228ff7899127f93d34` |
| Four-entity DWG result ZIP | 53,536 | `03e9251a0866ece6da1adbcf0ddc2e9d147e0ac05ec3757ce480af7e2079ff29` |
| 58-sheet DWG result ZIP | 5,336,341 | `7fe393f186ae3b2818a211f849b5e8f040866b7de3bce23b9552e935dbf1f3df` |
| Cancelled batch accounting ZIP | 18,352 | `8fa18e7a9454ccb08a5cef593bd60216ea4c96ef87e28c089132a2d9cd38145a` |

Each successful output archive contains DWG, the original DXF, the deterministically normalized DXF, WASM readback DXF, a per-drawing execution report and an SHA256 manifest. Every output began with the real DWG signature `AC1032`.

## Independent readback results

The validation script extracted the actual production-browser downloads. It decoded each DWG using a separately compiled native LibreDWG executable and inspected that decoded DXF with ezdxf 1.4.5. It compared original → normalized and original → native readback, including supported geometry, text, layer/style/linetype records, units, display settings, extents, saved model view and model-space opening.

| Gate | Result |
| --- | ---: |
| Actual production-browser checks | **21 / 21 passed** |
| Actual DWGs independently read | **59 / 59 passed** |
| Per-drawing native/ezdxf checks | **1,888 / 1,888 passed** |
| ZIP, manifest and original-source binding checks | **551 / 551 passed** |
| Manifest file hashes verified | **295** |
| Failed drawings | **0** |
| Non-GET/project-upload requests | **0** |
| Browser page errors / failed network requests | **0 / 0** |

The same reader binary had already passed the full runtime CI and was recovered without recompiling from its verified build cache. [Reader recovery run 48068661313](https://github.com/cxs503/TensorArchitect/actions/runs/48068661313) checked the fixed binary hash, official source archive hash, version and native dependencies. The actual WASM release had previously passed [runtime validation run 48066016244](https://github.com/cxs503/TensorArchitect/actions/runs/48066016244).

The native decoder and WASM writer share the LibreDWG upstream codebase; ezdxf independently inspects the decoded DXF. Receiving-application display, font substitution and print review in AutoCAD, ZWCAD or GstarCAD were **not run**.

## Browser behavior and security

The production page's actual response carried:

```text
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'
```

The dedicated worker response carried:

```text
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; object-src 'none'
```

The browser ran with normal same-origin/TLS checks. It did not enable `ignoreHTTPSErrors`, `--disable-web-security` or the managed Chromium helper's related security-disabling flags. No responses were mocked or replaced.

Cancellation produced a downloadable report accounting for all 58 indexed inputs, including original paths and source hashes. A wrong-unit DXF was rejected and invalidated the previous download. The 390-pixel viewport had no horizontal overflow.

## Measured network cost

The complete browser acceptance sequence took **86.988 seconds**. It observed **470 same-origin GET requests**, including **60 requests for the WASM file**. Playwright reported **127,685,319 response-body bytes** for native runtime assets; this is the browser's reported body-size measurement, not the sum of the uncompressed WASM file lengths.

The production visitor policy uses `private, no-store`, so the current independent worker-per-drawing implementation retrieves the engine repeatedly. This test retained the actual deployment policy and runtime. A future optimization may reuse already verified engine bytes within the standalone GPL page, but it must keep hash validation, bounded memory, cancellation and the real browser/native readback gates.

## Reproduction

The exact executed browser script SHA256 is `e9c27be2bbacbf3e81543988ff63ca418c1445b400e6ae99e36792ac17d9c60d`. The executed native archive checker SHA256 is `884d7e19e6b68c1d43324fddc424d9f0afbcc71739672409a0e509a6bfe64204`.

The production-origin script only uses public static inputs and the read-only status endpoint. It performs client-side generation, conversion, cancellation and Blob downloads; it does not save a cloud workspace or write server business data.

```sh
NATIVE_PLAYWRIGHT_ENTRY=/absolute/path/to/playwright/index.mjs \
NATIVE_CHROMIUM_MODULE=/absolute/path/to/chromium/build/esm/index.js \
NATIVE_DWG_EXPECTED_VERSION=0.19.1 \
NATIVE_DWG_EXPECTED_REVISION=f32f436102e7b1f36b9d7018db8441ff152d3077 \
node scripts/validate-native-dwg-live-browser.mjs

python scripts/validate-native-dwg-browser-archive.py /absolute/path/to/verified-native-reader
```

`NATIVE_CHROMIUM_MODULE` is optional when Playwright's own Chromium is installed. Where an existing managed HTTPS proxy is required, the script uses `HTTPS_PROXY` without logging its credentials. Both scripts write to `artifacts/native-dwg-wasm/`. A later production source revision must fail this historical expected-revision check until a new acceptance is explicitly run against the new release.

The complete public synthetic evidence package is `TensorArchitect-v0191-native-dwg-live-evidence.zip`, **3,455,909 bytes**, SHA256 `59e2d8d1fd82a22de8a3d9e0a95b939a023935a2a3fdd6d4ef3e379578576546`. It contains 247 members including all actual downloads, per-drawing original/normalized/native-readback files, complete raw reports and a package manifest. The package is a separately delivered acceptance artifact; it is not a static website asset.

## Scope

This acceptance covers supported millimeter, flat 2D LINE/CIRCLE/TEXT/LWPOLYLINE inputs and the current public production fixture. It demonstrates actual file conversion, normalization traceability and readback consistency. It does not establish regulatory compliance, professional design approval, structural safety, a complete construction document set, or receiving-CAD visual/print acceptance. `engineeringApproved` remains `false`.
