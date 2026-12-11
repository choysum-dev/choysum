// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package manifest

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/distmanifest"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestWriteDistManifest_NilSession(t *testing.T) {
	t.Parallel()
	rs := &distManifestTestScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	err := WriteDistManifest(context.Background(), rs, "bundle", filepath.Join(t.TempDir(), "m.json"))
	if err == nil || !strings.Contains(err.Error(), "scope session is nil") {
		t.Fatalf("error = %v, want scope session is nil", err)
	}
}

func TestWriteDistManifest_WebModulesCycleAndBlankNames(t *testing.T) {
	t.Parallel()

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "dist-web-cycle.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("auto migrate: %v", err)
	}

	for _, row := range []meta.Module{
		{Name: "   ", ApplicationStr: "auth", Status: meta.Installed},
		{Name: "webui", ApplicationStr: "web", Status: meta.Installed, WebEntryPoint: "web/index.ts"},
		{Name: "alpha", ApplicationStr: "alpha", Status: meta.Installed, DependsStr: []byte(`["beta", "beta", " ", "missing"]`)},
		{Name: "beta", ApplicationStr: "beta", Status: meta.Installed, DependsStr: []byte(`["alpha"]`)},
		{Name: "alpha-extra", ApplicationStr: "alpha", Status: meta.Installed, DependsStr: []byte(`["webui"]`)},
	} {
		if err := db.Create(&row).Error; err != nil {
			t.Fatalf("seed %q: %v", row.Name, err)
		}
	}

	var logBuf bytes.Buffer
	rs := &distManifestTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(&logBuf, nil)),
		session: &scope.Session{DB: db},
	}
	outPath := filepath.Join(t.TempDir(), "nested", distmanifest.DistManifestFileName)
	if err := WriteDistManifest(context.Background(), rs, " Bundle ", outPath); err != nil {
		t.Fatalf("WriteDistManifest: %v", err)
	}
	if !strings.Contains(logBuf.String(), "application_dependency_cycle") {
		t.Fatalf("expected cycle warning, logs=%q", logBuf.String())
	}

	data, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	var got distmanifest.DistManifestV2
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if !got.HasWeb {
		t.Fatal("expected HasWeb from web entry point")
	}
	if got.CompileBundleMode != "bundle" {
		t.Fatalf("CompileBundleMode = %q", got.CompileBundleMode)
	}
	if _, ok := got.Apps["web"]; ok {
		t.Fatalf("web application should be omitted, apps=%#v", got.Apps)
	}
	alpha := got.Apps["alpha"]
	if len(alpha.Dev.Modules) != 2 {
		t.Fatalf("alpha modules = %#v, want alpha + alpha-extra", alpha.Dev.Modules)
	}
}

func TestWriteDistManifest_WritePathFailures(t *testing.T) {
	t.Parallel()

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "dist-write-fail.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("auto migrate: %v", err)
	}
	if err := db.Create(&meta.Module{Name: "core", ApplicationStr: "core", Status: meta.Installed}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}
	rs := &distManifestTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}

	parentFile := filepath.Join(t.TempDir(), "parent-as-file")
	if err := os.WriteFile(parentFile, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	err = WriteDistManifest(context.Background(), rs, "bundle", filepath.Join(parentFile, "manifest.json"))
	if err == nil || !strings.Contains(err.Error(), "mkdir dist manifest parent") {
		t.Fatalf("error = %v, want mkdir parent failure", err)
	}
}

func TestDistManifestSeamGuards(t *testing.T) {
	if distManifestModuleListed(" ", map[string]bool{}) {
		t.Fatal("blank module name should not list")
	}
	uniq := map[string]bool{}
	if !distManifestModuleListed("core", uniq) || distManifestModuleListed("core", uniq) {
		t.Fatalf("uniq listing failed: %#v", uniq)
	}
	if distManifestAppIncluded(map[string]bool{"auth": true}, "auth") != true {
		t.Fatal("expected app included")
	}

	origAppIncluded := distManifestAppIncluded
	t.Cleanup(func() { distManifestAppIncluded = origAppIncluded })
	distManifestAppIncluded = func(map[string]bool, string) bool { return false }

	origMarshal := distManifestMarshalIndent
	t.Cleanup(func() { distManifestMarshalIndent = origMarshal })
	distManifestMarshalIndent = func(any, string, string) ([]byte, error) {
		return nil, os.ErrInvalid
	}
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "marshal-fail.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{Name: "core", ApplicationStr: "core", Status: meta.Installed}).Error; err != nil {
		t.Fatal(err)
	}
	rs := &distManifestTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	err = WriteDistManifest(context.Background(), rs, "bundle", filepath.Join(t.TempDir(), "m.json"))
	if err == nil || !strings.Contains(err.Error(), "marshal dist manifest") {
		t.Fatalf("marshal: %v", err)
	}

	distManifestMarshalIndent = origMarshal
	origWrite := distManifestWriteFile
	t.Cleanup(func() { distManifestWriteFile = origWrite })
	distManifestWriteFile = func(string, []byte, os.FileMode) error { return os.ErrPermission }
	err = WriteDistManifest(context.Background(), rs, "bundle", filepath.Join(t.TempDir(), "m.json"))
	if err == nil || !strings.Contains(err.Error(), "write dist manifest") {
		t.Fatalf("write: %v", err)
	}

	distManifestWriteFile = origWrite
	distManifestAppIncluded = origAppIncluded
	origListed := distManifestModuleListed
	t.Cleanup(func() {
		distManifestMarshalIndent = origMarshal
		distManifestWriteFile = origWrite
		distManifestAppIncluded = origAppIncluded
		distManifestModuleListed = origListed
	})
	distManifestModuleListed = func(string, map[string]bool) bool { return false }
	outPath := filepath.Join(t.TempDir(), "filtered.json")
	if err := WriteDistManifest(context.Background(), rs, "bundle", outPath); err != nil {
		t.Fatalf("filtered modules: %v", err)
	}
}

func TestStableTopoSortApps_IgnoresUnknownDeps(t *testing.T) {
	t.Parallel()
	apps := []string{"a", "b"}
	deps := map[string]map[string]bool{
		"a": {"ghost": true},
		"ghost": {"a": true},
	}
	got, cyclic := stableTopoSortApps(apps, deps)
	if cyclic || len(got) != 2 {
		t.Fatalf("topo = %#v cyclic=%v", got, cyclic)
	}
}
