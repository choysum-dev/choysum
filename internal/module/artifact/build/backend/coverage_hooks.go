// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendbuilder

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/evanw/esbuild/pkg/api"
	"gorm.io/gorm"
)

var (
	apiBuildFn                       = api.Build
	stagingWriteFileAtomicFn         = staging.WriteFileAtomic
	osMkdirAllFn                     = os.MkdirAll
	jsonMarshalBackendEnvFn          = json.Marshal
	filepathAbsFn                    = filepath.Abs
	entryPointImportsFindInstalledFn func(*gorm.DB) ([]*meta.Module, error)
	modmetaListDeclarationsFn        = modmeta.ListDeclarations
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
	entryPointImportsFindInstalledFn = nil
	modmetaListDeclarationsFn = modmeta.ListDeclarations
}
