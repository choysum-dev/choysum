// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPatchPackageJSONServiceEntryRejectsEmptyPath(t *testing.T) {
	_, err := patchPackageJSONServiceEntry([]byte(`{}`), "  ")
	if err == nil || !strings.Contains(err.Error(), "service entry path is empty") {
		t.Fatalf("expected empty entry error, got %v", err)
	}
}

func TestPatchPackageJSONServiceEntryRejectsInvalidJSON(t *testing.T) {
	_, err := patchPackageJSONServiceEntry([]byte(`{`), "./service/x.ts")
	if err == nil || !strings.Contains(err.Error(), "decode package.json") {
		t.Fatalf("expected decode error, got %v", err)
	}
}

func TestWithUnitTestServiceEntryIfPresentNoOpWithoutEntryFile(t *testing.T) {
	modulesPath := t.TempDir()
	called := false
	if err := withUnitTestServiceEntryIfPresent(modulesPath, "auth", func() error {
		called = true
		return nil
	}); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !called {
		t.Fatal("expected callback without unit_test_entry.ts")
	}
}

func TestPatchPackageJSONServiceEntry(t *testing.T) {
	raw := []byte(`{
  "name": "@choysum-dev/auth",
  "choysum": {
    "moduleName": "auth",
    "entryPoints": {
      "service": "./service/index.ts",
      "web": "./web/index.ts"
    }
  }
}`)
	patched, err := patchPackageJSONServiceEntry(raw, "./service/unit_test_entry.ts")
	if err != nil {
		t.Fatalf("patchPackageJSONServiceEntry: %v", err)
	}
	if !strings.Contains(string(patched), `"./service/unit_test_entry.ts"`) {
		t.Fatalf("expected patched service entry, got %s", patched)
	}
	if strings.Contains(string(patched), `"./service/index.ts"`) {
		t.Fatalf("expected service entry replaced, got %s", patched)
	}
}

func TestWithUnitTestServiceEntryIfPresentRestoresPackageJSON(t *testing.T) {
	modulesPath := t.TempDir()
	app := "auth"
	appDir := filepath.Join(modulesPath, app)
	serviceDir := filepath.Join(appDir, "service")
	if err := os.MkdirAll(serviceDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	original := []byte(`{"name":"auth","choysum":{"entryPoints":{"service":"./service/index.ts"}}}`)
	pkgPath := filepath.Join(appDir, "package.json")
	if err := os.WriteFile(pkgPath, original, 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	if err := os.WriteFile(filepath.Join(serviceDir, "unit_test_entry.ts"), []byte("export {}"), 0o644); err != nil {
		t.Fatalf("write unit_test_entry: %v", err)
	}

	called := false
	if err := withUnitTestServiceEntryIfPresent(modulesPath, app, func() error {
		called = true
		after, err := os.ReadFile(pkgPath)
		if err != nil {
			return err
		}
		if !strings.Contains(string(after), "unit_test_entry.ts") {
			t.Fatalf("expected temporary entry during fn, got %s", after)
		}
		return nil
	}); err != nil {
		t.Fatalf("withUnitTestServiceEntryIfPresent: %v", err)
	}
	if !called {
		t.Fatal("expected callback to run")
	}
	restored, err := os.ReadFile(pkgPath)
	if err != nil {
		t.Fatalf("read restored package.json: %v", err)
	}
	if string(restored) != string(original) {
		t.Fatalf("package.json not restored: got %q want %q", restored, original)
	}
}