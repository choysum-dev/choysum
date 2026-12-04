// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"path/filepath"
	"testing"
)

func TestWorkspaceGeneratedAPIDirs_PropagateRootErrors(t *testing.T) {
	t.Parallel()

	modulesPath := filepath.Join("tmp", "repo", "modules")
	if _, err := workspaceGeneratedAPIProtoDir(modulesPath, "auth", ""); err == nil {
		t.Fatal("expected proto dir empty-root error")
	}
	if _, err := workspaceGeneratedAPIWebDir(modulesPath, "auth", string(filepath.Separator)); err == nil {
		t.Fatal("expected web dir root-path error")
	}
	if _, err := workspaceGeneratedAPIServiceDir(modulesPath, "auth", ""); err == nil {
		t.Fatal("expected service dir empty-root error")
	}
	if _, _, _, err := WorkspaceGeneratedAPITargets(modulesPath, "auth", ""); err == nil {
		t.Fatal("expected targets empty-root error")
	}
}

func TestWorkspaceGeneratedAPIDirs_HappyPathMatchesTargets(t *testing.T) {
	t.Parallel()

	choysumRoot := t.TempDir()
	modulesPath := filepath.Join(t.TempDir(), "modules")
	protoDir, webDir, serviceDir, err := WorkspaceGeneratedAPITargets(modulesPath, "task", choysumRoot)
	if err != nil {
		t.Fatalf("WorkspaceGeneratedAPITargets: %v", err)
	}
	gotProto, err := workspaceGeneratedAPIProtoDir(modulesPath, "task", choysumRoot)
	if err != nil || gotProto != protoDir {
		t.Fatalf("protoDir=%q want=%q err=%v", gotProto, protoDir, err)
	}
	gotWeb, err := workspaceGeneratedAPIWebDir(modulesPath, "task", choysumRoot)
	if err != nil || gotWeb != webDir {
		t.Fatalf("webDir=%q want=%q err=%v", gotWeb, webDir, err)
	}
	gotService, err := workspaceGeneratedAPIServiceDir(modulesPath, "task", choysumRoot)
	if err != nil || gotService != serviceDir {
		t.Fatalf("serviceDir=%q want=%q err=%v", gotService, serviceDir, err)
	}
}
