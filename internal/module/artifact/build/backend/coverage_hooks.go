// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendbuilder

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	"github.com/evanw/esbuild/pkg/api"
)

var (
	apiBuildFn                = api.Build
	stagingWriteFileAtomicFn  = staging.WriteFileAtomic
	osMkdirAllFn              = os.MkdirAll
	jsonMarshalBackendEnvFn   = json.Marshal
	filepathAbsFn             = filepath.Abs
)

func init() {
	resetBackendCoverageHookDefaults()
}

func resetBackendCoverageHookDefaults() {
	apiBuildFn = api.Build
	stagingWriteFileAtomicFn = staging.WriteFileAtomic
	osMkdirAllFn = os.MkdirAll
	jsonMarshalBackendEnvFn = json.Marshal
	filepathAbsFn = filepath.Abs
}