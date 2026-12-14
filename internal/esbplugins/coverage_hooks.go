// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esbplugins

import "path/filepath"

var filepathRelFn = filepath.Rel

var normalizeModuleSpecPathFn = NormalizeModuleSpecPath

var evalSymlinksFn = filepath.EvalSymlinks
