// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
)

var (
	filepathAbsFn               = filepath.Abs
	filepathRelFn               = filepath.Rel
	osMkdirAllFn                = os.MkdirAll
	osWriteFileFn               = os.WriteFile
	osReadFileFn                = os.ReadFile
	jsonMarshalIndentTSConfigFn func(v any) ([]byte, error)
	stagingWriteFileAtomicFn    = staging.WriteFileAtomic
	stagingWithStagingDirFn     = staging.WithStagingDir
	readProtoAssetFn            func(name string) ([]byte, error)
	protoFSWalkDirFn            func(root string, fn fs.WalkDirFunc) error
	filepathWalkDirFn           = filepath.WalkDir
	jsonMarshalFn               = json.Marshal
	resolveProtoRegisterPathFn  = resolveProtoRegisterPath
)

func init() {
	resetGenerateCoverageHookDefaults()
}

func resetGenerateCoverageHookDefaults() {
	filepathAbsFn = filepath.Abs
	filepathRelFn = filepath.Rel
	osMkdirAllFn = os.MkdirAll
	osWriteFileFn = os.WriteFile
	osReadFileFn = os.ReadFile
	jsonMarshalIndentTSConfigFn = func(v any) ([]byte, error) {
		return json.MarshalIndent(v, "", "  ")
	}
	stagingWriteFileAtomicFn = staging.WriteFileAtomic
	stagingWithStagingDirFn = staging.WithStagingDir
	readProtoAssetFn = func(name string) ([]byte, error) { return protoFS.ReadFile(name) }
	protoFSWalkDirFn = func(root string, fn fs.WalkDirFunc) error { return fs.WalkDir(protoFS, root, fn) }
	filepathWalkDirFn = filepath.WalkDir
	jsonMarshalFn = json.Marshal
	resolveProtoRegisterPathFn = resolveProtoRegisterPath
}
