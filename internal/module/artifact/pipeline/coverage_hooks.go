// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package pipeline

import (
	"context"
	"os"
	"path/filepath"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
)

var (
	filepathWalkDirFn     = filepath.WalkDir
	filepathRelFn         = filepath.Rel
	osMkdirAllFn          = os.MkdirAll
	osReadFileFn          = os.ReadFile
	osWriteFileFn         = os.WriteFile
	mirrorDirFn           func(string, string) error
	stagingPrepareDirFn   = staging.PrepareDir
	stagingPrepareFileFn  = staging.PrepareFile
	dirStagingRollbackFn  = func(s *staging.DirStaging) error { return s.Rollback() }
	fileStagingRollbackFn = func(s *staging.FileStaging) error { return s.Rollback() }
	// coverageBlankGenerateModulesForAppProbe forces the install module-gen early-return path.
	coverageBlankGenerateModulesForAppProbe bool
	// coverageRollbackCommittedAfterManifestProbe runs rollbackCommitted after manifest commit.
	coverageRollbackCommittedAfterManifestProbe bool
	pipelineCheckContextFn                      = func(ctx context.Context) error {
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
