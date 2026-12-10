// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package pipeline

import (
	"context"
	"os"
	"path/filepath"
)

var (
	filepathWalkDirFn      = filepath.WalkDir
	filepathRelFn          = filepath.Rel
	osMkdirAllFn           = os.MkdirAll
	osReadFileFn           = os.ReadFile
	osWriteFileFn          = os.WriteFile
	mirrorDirFn            func(string, string) error
	pipelineCheckContextFn = func(ctx context.Context) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
			return nil
		}
	}
)

func init() {
	mirrorDirFn = mirrorDir
}
