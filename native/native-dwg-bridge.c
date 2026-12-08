/*
 * TensorArchitect standalone LibreDWG WebAssembly bridge.
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 TensorArchitect contributors.
 *
 * Fixed in-memory paths are owned by the host Web Worker. This module does not
 * open network sockets, read host files, or run a shell.
 */
#include <string.h>
#include <dwg.h>

static int source_error = 0;
static int write_error = 0;
static int readback_error = 0;

int ta_source_error(void) { return source_error; }
int ta_write_error(void) { return write_error; }
int ta_readback_error(void) { return readback_error; }
int ta_engine_version(void) { return strcmp(dwg_api_version_string(), "0.15") == 0 ? 15 : -1; }
int ta_critical_error(void) { return DWG_ERR_CRITICAL; }

int ta_convert(void) {
  Dwg_Data dwg;
  memset(&dwg, 0, sizeof(dwg));
  source_error = write_error = readback_error = 0;
  dwg.header.version = R_2018;
  source_error = dxf_read_file("/input.dxf", &dwg);
  if (source_error >= DWG_ERR_CRITICAL) {
    dwg_free(&dwg);
    return source_error;
  }
  /* Preserve DWG_OPTS_INDXF exactly as the upstream dxf2dwg program does. */
  dwg.opts &= ~DWG_OPTS_LOGLEVEL;
  dwg.header.version = R_2018;
  if (dwg.header.from_version == R_INVALID)
    dwg.header.from_version = dwg.header.version;
  write_error = dwg_write_file("/output.dwg", &dwg);
  dwg_free(&dwg);
  return source_error | write_error;
}

int ta_readback(void) {
  Dwg_Data dwg;
  memset(&dwg, 0, sizeof(dwg));
  readback_error = dwg_read_file("/output.dwg", &dwg);
  if (readback_error >= DWG_ERR_CRITICAL) {
    dwg_free(&dwg);
    return readback_error;
  }
  /* Same explicit UTF-8 readback version as the verified native CLI path. */
  if (dwg.header.from_version != dwg.header.version)
    dwg.header.from_version = dwg.header.version;
  dwg.header.version = R_2007;
  int result = dxf_write_file("/readback.dxf", &dwg, 0);
  dwg_free(&dwg);
  readback_error |= result;
  return readback_error;
}
