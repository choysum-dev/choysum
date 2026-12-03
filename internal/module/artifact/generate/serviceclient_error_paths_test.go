// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	"github.com/choysum-dev/choysum/pkg/meta"
)

// templateGlobalsMu serializes tests that mutate package-level template strings.
var templateGlobalsMu sync.Mutex

func TestServiceClientGenerate_ErrorPaths(t *testing.T) {
	t.Run("template parse error", func(t *testing.T) {
		templateGlobalsMu.Lock()
		t.Cleanup(templateGlobalsMu.Unlock)
		old := serviceClientTplStr
		serviceClientTplStr = "{{"
		t.Cleanup(func() { serviceClientTplStr = old })

		runtimeScope := newGeneratorScope(t)
		protoDir := t.TempDir()
		serviceDir := t.TempDir()
		if err := os.WriteFile(filepath.Join(protoDir, "partner.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
			t.Fatalf("write proto: %v", err)
		}
		gen := &serviceClientGenerator{
			runtimeScope:      runtimeScope,
			module:            &meta.Module{ApplicationStr: "crm"},
			modulesProtoDir:   protoDir,
			modulesServiceDir: serviceDir,
		}
		if _, err := gen.generate(context.Background(), testApp()); err == nil {
			t.Fatal("expected template parse error")
		}
	})

	t.Run("writeTo fails when service output directory is blocked", func(t *testing.T) {
		runtimeScope := newGeneratorScope(t)
		protoDir := t.TempDir()
		blockedPath := filepath.Join(t.TempDir(), "blocked")
		if err := os.WriteFile(blockedPath, []byte("file blocks mkdir"), 0o644); err != nil {
			t.Fatalf("write blocked path: %v", err)
		}
		if err := os.WriteFile(filepath.Join(protoDir, "partner.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
			t.Fatalf("write proto: %v", err)
		}
		gen := &serviceClientGenerator{
			runtimeScope:      runtimeScope,
			module:            &meta.Module{ApplicationStr: "crm"},
			modulesProtoDir:   protoDir,
			modulesServiceDir: blockedPath,
		}
		_, err := gen.generate(context.Background(), testApp())
		var pathErr *os.PathError
		if err == nil || !errors.As(err, &pathErr) || pathErr.Err != syscall.ENOTDIR {
			t.Fatalf("expected ENOTDIR writeTo failure, got %v", err)
		}
	})

	t.Run("staging branch honors canceled context", func(t *testing.T) {
		runtimeScope := newGeneratorScope(t)
		protoDir, _, _, err := WorkspaceGeneratedAPITargets(runtimeScope.cfg.ModulesPath, "crm", runtimeScope.cfg.DefaultChoysumPath)
		if err != nil {
			t.Fatalf("WorkspaceGeneratedAPITargets: %v", err)
		}
		if err := os.MkdirAll(protoDir, 0o755); err != nil {
			t.Fatalf("mkdir proto dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(protoDir, "partner.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
			t.Fatalf("write proto: %v", err)
		}
		gen := &serviceClientGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
		ctx, cancel := context.WithCancel(staging.WithTmpRoot(context.Background(), t.TempDir()))
		cancel()
		if _, err := gen.generate(ctx, testApp()); err == nil {
			t.Fatal("expected canceled context error from staging path")
		}
	})

	t.Run("workspace target resolution requires defaultChoysum path", func(t *testing.T) {
		runtimeScope := newGeneratorScope(t)
		runtimeScope.cfg.DefaultChoysumPath = ""
		gen := &serviceClientGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
		if _, err := gen.collectProtoFiles("crm"); err == nil || !strings.Contains(err.Error(), "resolve workspace generated api targets") {
			t.Fatalf("expected workspace resolution error from collectProtoFiles, got %v", err)
		}
	})
}

func TestProtobufGenerate_PureErrorPaths(t *testing.T) {
	t.Run("workspace target resolution without default choysum path", func(t *testing.T) {
		runtimeScope := newGeneratorScope(t)
		runtimeScope.cfg.DefaultChoysumPath = ""
		gen := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
		if _, err := gen.generate(context.Background(), testApp()); err == nil || !strings.Contains(err.Error(), "resolve workspace generated api targets") {
			t.Fatalf("expected workspace resolution error, got %v", err)
		}
	})

	t.Run("template execute error", func(t *testing.T) {
		templateGlobalsMu.Lock()
		t.Cleanup(templateGlobalsMu.Unlock)
		old := tplStr
		tplStr = `{{ call .Models }}`
		t.Cleanup(func() { tplStr = old })

		runtimeScope := newGeneratorScope(t)
		gen := &protobufGenerator{
			runtimeScope:    runtimeScope,
			module:          &meta.Module{ApplicationStr: "crm"},
			modulesProtoDir: t.TempDir(),
			distAppDir:      filepath.Join(t.TempDir(), "apps", "crm"),
		}
		if _, err := gen.generate(context.Background(), testApp()); err == nil || !strings.Contains(err.Error(), "error executing template") {
			t.Fatalf("expected template execute error, got %v", err)
		}
	})

	t.Run("syncProtoToDistDirect mkdir dist failure", func(t *testing.T) {
		runtimeScope := newGeneratorScope(t)
		src := t.TempDir()
		if err := os.WriteFile(filepath.Join(src, "a.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
			t.Fatalf("write proto: %v", err)
		}
		blocker := filepath.Join(t.TempDir(), "blocker")
		if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
			t.Fatalf("write blocker: %v", err)
		}
		gen := &protobufGenerator{
			runtimeScope: runtimeScope,
			module:       &meta.Module{ApplicationStr: "auth"},
			distAppDir:   filepath.Join(blocker, "apps", "auth"),
		}
		err := gen.syncProtoToDistDirect(context.Background(), src)
		var pathErr *os.PathError
		if err == nil || !errors.As(err, &pathErr) || pathErr.Err != syscall.ENOTDIR {
			t.Fatalf("expected ENOTDIR syncProtoToDistDirect failure, got %v", err)
		}
	})
}
