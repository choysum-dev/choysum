// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import (
	"context"
	"encoding/json"
	cp "github.com/otiai10/copy"
	"io"
	"net/http"
	"os"
	"path/filepath"
)

var (
	httpNewRequestWithContextFn   = http.NewRequestWithContext
	jsonMarshalNormalizedAuthorFn = func(v any) ([]byte, error) { return json.Marshal(v) }
	osMkdirTempFn                 = os.MkdirTemp
	osCreateTempTarballFn         = os.CreateTemp
	osOpenFileTarballFn           = os.OpenFile
	osOpenDownloadedTarballFn     = os.Open
	osReadFileFn                  = os.ReadFile
	filepathRelFn                 = filepath.Rel
	ioCopyTarballBodyFn           = io.Copy
	osFileSyncFn                  = func(f *os.File) error { return f.Sync() }
	closeTarballTempFileFn        = func(f *os.File) error { return f.Close() }
	osMkdirAllExtractFn           = os.MkdirAll
	osOpenFileExtractFn           = os.OpenFile
	osStatModuleTargetFn          = os.Stat
	closeDownloadOutFileFn        = func(f *os.File) error { return f.Close() }
	inspectRegistryPackageFn      func(*SourceRegistryProvider, context.Context, string, string, string, string) (*packageInspection, error)
	copyModuleSourceFn            = func(from, to string) error {
		return cp.Copy(from, to, cp.Options{
			Skip: func(srcinfo os.FileInfo, src, dest string) (bool, error) {
				if srcinfo.IsDir() && srcinfo.Name() == ".git" {
					return true, nil
				}
				return false, nil
			},
		})
	}
)
