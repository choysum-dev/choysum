// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
)

var (
	filepathAbsFn               = filepath.Abs
	filepathRelFn               = filepath.Rel
	osMkdirAllFn                = os.MkdirAll
	osWriteFileFn               = os.WriteFile
	jsonMarshalIndentTSConfigFn = func(v any) ([]byte, error) {
		return json.MarshalIndent(v, "", "  ")
	}
	stagingWriteFileAtomicFn = staging.WriteFileAtomic
)
