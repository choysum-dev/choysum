// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package schema

import (
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
)

// Production AutoMigrate is limited to catalog bootstrap, Go-only tables, and
// explicit test fixtures that live outside *_test.go.
var productionAutoMigrateAllowlist = map[string]string{
	"internal/module/lifecycle/catalog_schema_once.go":     "catalog bootstrap",
	"internal/module/lifecycle/modulemanager.go":           "catalog bootstrap",
	"internal/module/meta/dual_store.go":                   "catalog bootstrap",
	"internal/module/meta/ui_resource_menu_route_index.go": "catalog bootstrap",
	"internal/module/meta/ops_schema_cutover.go":           "ops catalog tables",
	"internal/provision/lease.go":                          "Go-only meta_lock_lease",
	"internal/testing/e2e/runner.go":                       "e2e catalog fixture",
	"internal/i18n/models/translation_term.go":             "test fixture helper",
	"internal/export/hub/hub_test_helpers.go":              "export hub test fixture",
}

var (
	autoMigrateCallRE             = regexp.MustCompile(`\bAutoMigrate\s*\(`)
	migrateTranslationTermTableRE = regexp.MustCompile(`\bMigrateTranslationTermTable\s*\(`)
)

func TestProductionAutoMigrateStaysOnAuthorityAllowlist(t *testing.T) {
	root := repoRootFromThisFile(t)
	var unexpected []string
	err := filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			switch d.Name() {
			case ".git", ".choysum", "node_modules", "vendor", "dist":
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		rel, relErr := filepath.Rel(root, path)
		if relErr != nil {
			return relErr
		}
		rel = filepath.ToSlash(rel)
		src, readErr := os.ReadFile(path)
		if readErr != nil {
			return readErr
		}
		text := string(src)
		if autoMigrateCallRE.MatchString(text) {
			if _, ok := productionAutoMigrateAllowlist[rel]; !ok {
				unexpected = append(unexpected, rel+": AutoMigrate")
			}
		}
		if migrateTranslationTermTableRE.MatchString(text) && rel != "internal/i18n/models/translation_term.go" {
			unexpected = append(unexpected, rel+": MigrateTranslationTermTable")
		}
		return nil
	})
	if err != nil {
		t.Fatalf("walk repo: %v", err)
	}
	if len(unexpected) > 0 {
		t.Fatalf("production DDL escaped schema authority:\n%s", strings.Join(unexpected, "\n"))
	}
}

func TestProductionAutoMigrateAllowlistFilesExist(t *testing.T) {
	root := repoRootFromThisFile(t)
	for rel := range productionAutoMigrateAllowlist {
		path := filepath.Join(root, filepath.FromSlash(rel))
		src, err := os.ReadFile(path)
		if err != nil {
			t.Errorf("allowlist file missing: %s: %v", rel, err)
			continue
		}
		if !autoMigrateCallRE.Match(src) {
			t.Errorf("allowlist file no longer calls AutoMigrate: %s", rel)
		}
	}
}

func repoRootFromThisFile(t *testing.T) string {
	t.Helper()
	_, thisFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	dir := filepath.Dir(thisFile)
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("go.mod not found above test file")
		}
		dir = parent
	}
}
