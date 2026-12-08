#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Requires Emscripten 4.0.20 activated by the caller. No credential reads.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${NATIVE_DWG_BUILD_DIR:-$ROOT/.native-dwg-build}"
OUTPUT="$ROOT/dist/vendor/native-dwg"
VERSION=0.15
EXPECTED=fa24ad4798fcb68ac3432bc6658f037a58d094bde764fa2ca32d86a25266b48d
mkdir -p "$WORK" "$OUTPUT"
emcc --version | head -1 | tee "$WORK/toolchain-version.txt"
if ! emcc --version | head -1 | grep -Fq '4.0.20'; then
  echo 'The native DWG WASM build requires Emscripten 4.0.20.' >&2
  exit 1
fi
ARCHIVE="$WORK/libredwg-$VERSION.tar.xz"
if [ ! -f "$ARCHIVE" ]; then
  curl --fail --location --retry 3 --max-time 300 "https://github.com/LibreDWG/libredwg/releases/download/$VERSION/libredwg-$VERSION.tar.xz" -o "$ARCHIVE"
fi
sha256sum "$ARCHIVE"
echo "$EXPECTED  $ARCHIVE" | sha256sum --check
if [ ! -d "$WORK/libredwg-$VERSION" ]; then
  tar -xJf "$ARCHIVE" -C "$WORK"
fi
SOURCE="$WORK/libredwg-$VERSION"
mkdir -p "$WORK/wasm"
if [ ! -f "$WORK/wasm/Makefile" ]; then
  (cd "$WORK/wasm" &&
    emconfigure "$SOURCE/configure" CFLAGS="-O2 -sUSE_ZLIB=1 -DNDEBUG" CC=emcc \
      --host=wasm32-unknown-emscripten --disable-docs --disable-python --disable-bindings \
      --disable-shared --disable-json)
fi
emmake make -j2 -C "$WORK/wasm/src"
emcc -O2 -DNDEBUG -sUSE_ZLIB=1 \
  -I"$WORK/wasm/src" -I"$SOURCE/include" -I"$SOURCE/src" \
  "$ROOT/native/native-dwg-bridge.c" "$WORK/wasm/src/.libs/libredwg.a" \
  --no-entry -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createNativeDwg \
  -sENVIRONMENT=worker,node -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=33554432 -sMAXIMUM_MEMORY=268435456 -sSTACK_SIZE=5242880 \
  -sDYNAMIC_EXECUTION=0 -sFILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS='["_ta_convert","_ta_readback","_ta_source_error","_ta_write_error","_ta_readback_error","_ta_engine_version","_ta_critical_error"]' \
  -sEXPORTED_RUNTIME_METHODS='["FS","ccall"]' \
  -o "$OUTPUT/native-dwg-engine.js"
cp "$SOURCE/COPYING" "$OUTPUT/GPL-3.0.txt"
python3 - "$ROOT" "$WORK" "$OUTPUT" <<'PY'
import hashlib,json,pathlib,sys,zipfile
root,work,out=map(pathlib.Path,sys.argv[1:])
archive=work/'libredwg-0.15.tar.xz'
files=[
 (archive,'libredwg-0.15.tar.xz'),
 (root/'native/native-dwg-bridge.c','native-dwg-bridge.c'),
 (root/'scripts/build-native-dwg-wasm.sh','build-native-dwg-wasm.sh'),
 (out/'GPL-3.0.txt','COPYING'),
 (root/'native/generate-native-dwg-template.py','native/generate-native-dwg-template.py'),
 (root/'docs/NATIVE_DWG_WEB.md','docs/NATIVE_DWG_WEB.md'),
 (root/'.github/workflows/native-dwg-browser.yml','.github/workflows/native-dwg-browser.yml'),
]
for folder,pattern in [('dist','native-dwg*'),('dist/core','native-dwg*.js'),('scripts','*native-dwg*'),('native','native-dwg*'),('tests','native-dwg*.test.mjs')]:
 for p in sorted((root/folder).glob(pattern)):
  if p.is_file() and all(existing!=p for existing,_ in files): files.append((p,p.relative_to(root).as_posix()))
for p in sorted((root/'native/licenses').glob('*.txt')): files.append((p,'licenses/'+p.name))
source_note='LibreDWG 0.15 is GPL-3.0-or-later. The bridge and its build script are GPL-3.0-or-later.\nUse Emscripten 4.0.20 from emsdk commit e4fe26ef59168ff44f4c23c466e497bf60b3411e.\nThe original, complete upstream source archive is included. It is not a modified upstream tree.\nThe bridge source and the exact compilation command are included. Place bridge under native/ and script under scripts/ in a checkout before running the script.\n'
with zipfile.ZipFile(out/'corresponding-source.zip','w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
 for p,name in files:
  info=zipfile.ZipInfo(name,date_time=(2026,12,8,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED
  z.writestr(info,p.read_bytes())
 info=zipfile.ZipInfo('BUILD.txt',date_time=(2026,12,8,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED
 z.writestr(info,source_note)
records=[]
for p in sorted(out.iterdir()):
 if p.is_file() and p.name!='PROVENANCE.json':
  b=p.read_bytes();records.append({'name':p.name,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()})
report={
 'format':'tensorarchitect-native-dwg-wasm-assets','schemaVersion':1,
 'engine':'LibreDWG','engineVersion':'0.15','emscriptenVersion':'4.0.20',
 'sourceArchiveSHA256':'fa24ad4798fcb68ac3432bc6658f037a58d094bde764fa2ca32d86a25266b48d',
 'sourceURL':'https://github.com/LibreDWG/libredwg/releases/download/0.15/libredwg-0.15.tar.xz',
 'license':'GPL-3.0-or-later','correspondingSource':'corresponding-source.zip',
 'memoryMaximumBytes':268435456,'files':records,'thirdPartyNotices':'corresponding-source.zip/licenses/',
 'engineeringApproved':False,'validation':'requires actual conversion and independent readback',
}
(out/'PROVENANCE.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report))
PY
