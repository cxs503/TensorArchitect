# Native DWG delivery — fixed LibreDWG 0.15

This optional local CLI converts the platform's DXF drawing set to an actual **DWG R2018 (`AC1032`)**. It is separate from the deployed browser export. It does not rename a DXF extension and does not upload drawings to an external service.

## Verified result on 2026-12-08

Both R01 and R02 stair drawing sets completed native conversion and strict readback. Each retains **1,054 modelspace entities: 815 LINE, 235 TEXT and 4 CIRCLE**. Millimetres, all decoded Unicode text, layers, styles, dash patterns, global linetype scale and each supported entity's geometric/text properties matched the source. Independent `ezdxf 1.4.5` parsing of the readback DXF reported zero audit errors and zero fixes.

A separate fixture also passed with a Chinese layer name, Chinese TEXT, a closed LWPOLYLINE with nonzero bulge and start/end widths, a LINE and a CIRCLE. The closed flag, vertices, widths and bulge values are explicitly compared.

R2007 also passed the same native 0.15 roundtrip, but another WASM consumer returned `VALUEOUTOFBOUNDS` while reading it. **R2007 is therefore excluded from this initial delivery CLI.** Native self-roundtrip success does not establish compatibility with another reader. The delivery default and sole supported output version is R2018.

## Requirements and provenance

- Python with `ezdxf` (verified with 1.4.5).
- Explicit local `dxf2dwg` and `dwg2dxf` executables reporting exactly `0.15`.
- Official source release: <https://github.com/LibreDWG/libredwg/releases/tag/0.15>.
- Source archive: <https://github.com/LibreDWG/libredwg/releases/download/0.15/libredwg-0.15.tar.xz>.
- Verified source SHA256: `fa24ad4798fcb68ac3432bc6658f037a58d094bde764fa2ca32d86a25266b48d`.
- LibreDWG is GPLv3-or-later. This delivery contains a subprocess wrapper, **not the LibreDWG binaries, source archive or runtime**. It does not change the repository's license. Any future runtime distribution or browser/WASM integration needs its own license review.

For this experiment the source was built only in a temporary directory. No system install was performed:

```sh
./configure --disable-bindings --disable-docs --disable-shared --disable-python --disable-dependency-tracking --disable-Werror 'CFLAGS=-O0 -g0'
make -C src -j2
make -C programs -j2 dxf2dwg dwg2dxf dwgread
```

The official source archive automatically set `IS_RELEASE=1`. An explicit `--enable-release` was unnecessary and would additionally require GNU plotutils, which is unrelated to this conversion path.

## Run the optional CLI

```sh
python scripts/cad-libredwg.py \
  --input /path/to/stair-drawing-set.dxf \
  --output /path/to/new-stair-drawing-set.dwg \
  --bin-dir /path/to/libredwg-0.15/programs \
  --version R2018 \
  --report /path/to/new-stair-dwg-report.json
```

Both output paths must be new files in existing directories. An installed runtime is required; the wrapper never downloads software, accepts license agreements or guesses an executable from drawing content. Source drawings must declare millimetres (`$INSUNITS=4`), contain supported entities only and pass `ezdxf` audit without repairs.

The pipeline:

1. Parse and audit the source DXF. Reject unsupported entities, paper-space entities, custom blocks and external references rather than skipping them.
2. Use `ezdxf` to write complete DXF tables as UTF-8 R2007. Decode `\U+xxxx` text escapes to the same Unicode text. Calculate finite extents with `ezdxf.bbox.extents`, set the modelspace layout/header extents, and prepare a single saved `*Active` WCS viewport with `ezdxf.zoom.extents` and a 10% margin. Compare all entities, text and styles against the source before conversion; only the drawing extents and initial view metadata are intentionally prepared anew.
3. Execute the pinned native `dxf2dwg` as R2018 and require a successful exit plus the real `AC1032` signature.
4. Execute native `dwg2dxf`, parse the resulting DXF with `ezdxf`, and repeat full supported-entity semantic comparisons. Also require that the saved header/layout extents are finite, non-sentinel and cover the geometry, and that the saved active viewport covers the complete drawing.
5. Publish the DWG only if every check passes. Otherwise no final DWG is written. Record executable versions and hashes, source/output hashes, checks and limitations in the report.

The semantic comparison checks modelspace records independent of entity order and regenerated handles. It includes LINE endpoints, CIRCLE centre/radius, TEXT content/placement/height/width/rotation/alignment and LWPOLYLINE vertices/closure/widths/bulges. Coordinate values are compared after normalization to seven decimal places in millimetres. Layer properties, font references, simple dash patterns, units and layouts must also match.

## Regression checks

```sh
python -m unittest discover -s tests -p test_cad_libredwg.py -v
```

Eight regression checks require `ezdxf` but no native runtime. They catch endpoint changes even when entity counts and bounds are unchanged, lost Chinese characters, lost polyline closure, changed text rotation, unsupported entity omission and overwriting an existing output. They also confirm that initial-view preparation leaves entities untouched and that sentinel extents or an off-screen viewport fail validation. The real native end-to-end conversions are recorded separately and are not replaced by those unit checks.

## Delivery boundary

The supported entity types are LINE, CIRCLE, TEXT and LWPOLYLINE. Associative CAD DIMENSION objects, complex blocks, custom objects and paper-space printing layouts are outside this initial wrapper's scope. Existing dimensions remain editable LINE/TEXT graphics; the source modelspace sheet frames remain in modelspace.

Unicode text and font references survive the tested conversion. Actual Chinese glyph display still depends on fonts available in the receiving CAD application; this wrapper does not embed fonts or silently replace source font styles. Both native encode and decode use LibreDWG, while `ezdxf` independently parses the intermediate DXF. No desktop AutoCAD visual review or engineering approval is claimed.

The two delivered files contain editable native CAD entities and are ready for receiving-application review. Their construction-draft and dimension-review status is unchanged by changing the file format.
