// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/choysum-dev/choysum/internal/module/origin/contract"
)

var (
	osGetwdFn                  = os.Getwd
	filepathAbsFn              = filepath.Abs
	osStatFn                   = os.Stat
	osMkdirAllFn               = os.MkdirAll
	osOpenFileFn               = os.OpenFile
	osRenameFn                 = os.Rename
	osRemoveAllFn              = os.RemoveAll
	osCreateTempFn             = os.CreateTemp
	osReadFileFn               = os.ReadFile
	osHostnameFn               = os.Hostname
	parseInputFn               = ParseInput
	parsePackageJSONToModuleFn = contract.ParsePackageJSONToModule
	jsonMarshalLeaseFn         = func(lease ModulesLockLease) ([]byte, error) { return json.Marshal(lease) }
	jsonMarshalIndentLockFn    = func(lock *WorkspaceModulesLock) ([]byte, error) {
		return json.MarshalIndent(lock, "", "  ")
	}
	workspaceChoysumDirFn       = workspaceChoysumDir
	modulesLockAcquireAttempts  = 2
	writeModulesLockTempBytesFn = func(f *os.File, payload []byte) (int, error) { return f.Write(payload) }
	closeModulesLockTempFileFn  = func(f *os.File) error { return f.Close() }
)
