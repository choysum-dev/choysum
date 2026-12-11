// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"context"
	"os"
	"path/filepath"
)

var (
	filepathAbsFn          = filepath.Abs
	filepathVolumeNameFn   = filepath.VolumeName
	osStatFn               = os.Stat
	osMkdirAllFn           = os.MkdirAll
	osReadDirFn            = os.ReadDir
	osRemoveAllFn          = os.RemoveAll
	osRemoveFn             = os.Remove
	osRenameFn             = os.Rename
	osCreateTempFn         = os.CreateTemp
	workspaceTmpFn         = WorkspaceStagingRoot
	writeFileAtomicWriteFn = func(f *os.File, data []byte) (int, error) { return f.Write(data) }
	writeFileAtomicChmodFn = func(f *os.File, perm os.FileMode) error { return f.Chmod(perm) }
	writeFileAtomicCloseFn = func(f *os.File) error { return f.Close() }
	cleanupCheckContextFn  = func(ctx context.Context) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
			return nil
		}
	}
)
