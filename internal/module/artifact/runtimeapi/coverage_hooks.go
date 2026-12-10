// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtimeapi

import (
	"io"
	"os"
	"path/filepath"
)

var (
	osStatFn          = os.Stat
	osMkdirAllFn      = os.MkdirAll
	filepathWalkDirFn = filepath.WalkDir
	filepathRelFn     = filepath.Rel
	ioCopyFn          = io.Copy
	osOpenFn          = os.Open
	osOpenFileFn      = os.OpenFile
)
