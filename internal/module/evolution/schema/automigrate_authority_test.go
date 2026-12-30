// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package schema

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Production AutoMigrate is limited to catalog bootstrap, Go-only tables, and
// explicit test fixtures that live outside *_test.go. Each allowlisted file may
// only pass the listed argument names or model types.
var productionAutoMigrateAllowlist = map[string]map[string]bool{
	"internal/module/lifecycle/catalog_schema_once.go":     {"entities": true},
	"internal/module/lifecycle/modulemanager.go":           {"entities": true},
	"internal/module/meta/dual_store.go":                   {"ents": true},
	"internal/module/meta/ui_resource_menu_route_index.go": {"model": true, "UiResourceMenuRoute": true},
	"internal/module/meta/ops_schema_cutover.go":           {"ModuleMigration": true, "ModuleSourceSnapshot": true},
	"internal/provision/lease.go":                          {"LockLease": true},
	"internal/testing/e2e/runner.go":                       {"ModuleSourceSnapshot": true},
	"internal/i18n/models/translation_term.go":             {"TranslationTerm": true},
	"internal/export/hub/hub_test_helpers.go":              {"Model": true, "Field": true},
}

const translationTermHelperFile = "internal/i18n/models/translation_term.go"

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
		calls, parseErr := productionCalls(path, src)
		if parseErr != nil {
			return parseErr
		}
		allowedArgs, allowedFile := productionAutoMigrateAllowlist[rel]
		for _, call := range calls.autoMigrate {
			if !allowedFile {
				unexpected = append(unexpected, rel+": AutoMigrate")
				continue
			}
			for _, arg := range call {
				if !allowedArgs[arg] {
					unexpected = append(unexpected, rel+": AutoMigrate arg "+arg)
				}
			}
		}
		if calls.migrateTranslationTerm && rel != translationTermHelperFile {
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
	for rel, allowedArgs := range productionAutoMigrateAllowlist {
		path := filepath.Join(root, filepath.FromSlash(rel))
		src, err := os.ReadFile(path)
		if err != nil {
			t.Errorf("allowlist file missing: %s: %v", rel, err)
			continue
		}
		calls, parseErr := productionCalls(path, src)
		if parseErr != nil {
			t.Errorf("parse %s: %v", rel, parseErr)
			continue
		}
		if len(calls.autoMigrate) == 0 {
			t.Errorf("allowlist file no longer calls AutoMigrate: %s", rel)
			continue
		}
		for _, call := range calls.autoMigrate {
			for _, arg := range call {
				if !allowedArgs[arg] {
					t.Errorf("allowlist file %s has unexpected AutoMigrate arg %s", rel, arg)
				}
			}
		}
	}

	helper := filepath.Join(root, filepath.FromSlash(translationTermHelperFile))
	src, err := os.ReadFile(helper)
	if err != nil {
		t.Fatalf("translation term helper missing: %v", err)
	}
	calls, parseErr := productionCalls(helper, src)
	if parseErr != nil {
		t.Fatalf("parse translation term helper: %v", parseErr)
	}
	if !calls.migrateTranslationTermDef {
		t.Fatal("translation term helper no longer defines MigrateTranslationTermTable")
	}
}

type productionCallScan struct {
	autoMigrate               [][]string
	migrateTranslationTerm    bool
	migrateTranslationTermDef bool
}

func productionCalls(path string, src []byte) (productionCallScan, error) {
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, path, src, 0)
	if err != nil {
		return productionCallScan{}, err
	}
	var scan productionCallScan
	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if ok && fn.Name != nil && fn.Name.Name == "MigrateTranslationTermTable" {
			scan.migrateTranslationTermDef = true
		}
	}
	ast.Inspect(file, func(n ast.Node) bool {
		call, ok := n.(*ast.CallExpr)
		if !ok {
			return true
		}
		switch fun := call.Fun.(type) {
		case *ast.SelectorExpr:
			if fun.Sel != nil && fun.Sel.Name == "AutoMigrate" {
				scan.autoMigrate = append(scan.autoMigrate, autoMigrateArgNames(call))
			}
			if fun.Sel != nil && fun.Sel.Name == "MigrateTranslationTermTable" {
				scan.migrateTranslationTerm = true
			}
		case *ast.Ident:
			if fun.Name == "MigrateTranslationTermTable" {
				scan.migrateTranslationTerm = true
			}
		}
		return true
	})
	return scan, nil
}

func autoMigrateArgNames(call *ast.CallExpr) []string {
	names := make([]string, 0, len(call.Args))
	for _, arg := range call.Args {
		name := exprName(arg)
		if name == "" {
			name = "<unknown>"
		}
		names = append(names, name)
	}
	return names
}

func exprName(expr ast.Expr) string {
	switch e := expr.(type) {
	case *ast.Ident:
		return e.Name
	case *ast.SelectorExpr:
		if e.Sel != nil {
			return e.Sel.Name
		}
	case *ast.StarExpr:
		return exprName(e.X)
	case *ast.UnaryExpr:
		return exprName(e.X)
	case *ast.CompositeLit:
		return exprName(e.Type)
	case *ast.ParenExpr:
		return exprName(e.X)
	case *ast.IndexExpr:
		return exprName(e.X)
	}
	return ""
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
