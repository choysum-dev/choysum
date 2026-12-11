// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"errors"
	"os"
	"strings"
	"testing"
)

var errGenerateCoverage = errors.New("generate coverage guard")

func restoreGenerateTSConfigHooks(t *testing.T) {
	t.Helper()
	origAbs, origRel, origMarshal, origStaging := filepathAbsFn, filepathRelFn, jsonMarshalIndentTSConfigFn, stagingWriteFileAtomicFn
	t.Cleanup(func() {
		filepathAbsFn = origAbs
		filepathRelFn = origRel
		jsonMarshalIndentTSConfigFn = origMarshal
		stagingWriteFileAtomicFn = origStaging
	})
}

func TestBuildWorkspaceGeneratedTSConfigRelFailure(t *testing.T) {
	restoreGenerateTSConfigHooks(t)
	filepathRelFn = func(string, string) (string, error) { return "", errGenerateCoverage }
	if _, err := buildWorkspaceGeneratedTSConfig(t.TempDir(), t.TempDir()); err == nil {
		t.Fatal("expected rel failure")
	}
}

func TestBuildWorkspaceGeneratedTSConfigMarshalFailure(t *testing.T) {
	restoreGenerateTSConfigHooks(t)
	jsonMarshalIndentTSConfigFn = func(any) ([]byte, error) { return nil, errGenerateCoverage }
	if _, err := buildWorkspaceGeneratedTSConfig(t.TempDir(), t.TempDir()); err == nil {
		t.Fatal("expected marshal failure")
	}
}

func TestEnsureWorkspaceGeneratedTSConfigAbsAndWriteFailures(t *testing.T) {
	restoreGenerateTSConfigHooks(t)
	runtimeScope := newGeneratorScope(t)
	filepathAbsFn = func(path string) (string, error) {
		if strings.HasSuffix(path, "tsconfig.json") {
			return "", errGenerateCoverage
		}
		return path, nil
	}
	if _, err := ensureWorkspaceGeneratedTSConfig(runtimeScope); err == nil {
		t.Fatal("expected abs failure")
	}

	restoreGenerateTSConfigHooks(t)
	stagingWriteFileAtomicFn = func(string, []byte, os.FileMode) error { return errGenerateCoverage }
	if _, err := ensureWorkspaceGeneratedTSConfig(newGeneratorScope(t)); err == nil {
		t.Fatal("expected write failure")
	}
}
