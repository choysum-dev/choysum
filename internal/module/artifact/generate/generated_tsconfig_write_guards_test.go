// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEnsureWorkspaceGeneratedTSConfig_WriteBlocked(t *testing.T) {
	t.Parallel()
	runtimeScope := newGeneratorScope(t)
	generatedRoot, err := WorkspaceGeneratedAPIRoot(runtimeScope.cfg.ModulesPath, runtimeScope.cfg.DefaultChoysumPath)
	if err != nil {
		t.Fatalf("WorkspaceGeneratedAPIRoot: %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(generatedRoot), 0o755); err != nil {
		t.Fatalf("mkdir parent: %v", err)
	}
	if err := os.WriteFile(generatedRoot, []byte("not-a-directory"), 0o644); err != nil {
		t.Fatalf("occupy generated root path: %v", err)
	}

	_, err = ensureWorkspaceGeneratedTSConfig(runtimeScope)
	if err == nil {
		t.Fatal("expected write failure")
	}
	info, statErr := os.Stat(generatedRoot)
	if statErr != nil {
		t.Fatalf("generated root should remain a regular file: %v", statErr)
	}
	if !info.Mode().IsRegular() {
		t.Fatalf("generated root should remain a regular file, mode=%v", info.Mode())
	}
	if !strings.Contains(err.Error(), "mkdir parent") && !strings.Contains(err.Error(), "write temp file") {
		t.Fatalf("expected mkdir/write temp failure, got %v", err)
	}
}
