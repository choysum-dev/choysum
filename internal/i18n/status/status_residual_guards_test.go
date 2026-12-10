// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package status

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/i18n/extract"
)

func TestCheckModuleStatErrorsOnPaths(t *testing.T) {
	root := t.TempDir()
	moduleRoot := filepath.Join(root, "demo")
	i18nDir := filepath.Join(moduleRoot, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(`msgid ""
msgstr ""
`), 0o644); err != nil {
		t.Fatal(err)
	}
	poPath := filepath.Join(i18nDir, "zh_CN.po")
	if err := os.WriteFile(poPath, []byte(`msgctxt "a@t"
msgid "Hi"
msgstr "你好"
`), 0o644); err != nil {
		t.Fatal(err)
	}

	origStat := osStatFn
	t.Cleanup(func() { osStatFn = origStat })
	statErr := errors.New("i18n dir stat boom")
	osStatFn = func(name string) (os.FileInfo, error) {
		if name == i18nDir {
			return nil, statErr
		}
		return origStat(name)
	}
	if _, err := StatusReport(Options{
		ModulesPath:  root,
		Modules:      []string{"demo"},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	}); err == nil || !strings.Contains(err.Error(), "i18n dir stat boom") {
		t.Fatalf("i18n dir stat: %v", err)
	}

	poStatErr := errors.New("po path stat boom")
	osStatFn = func(name string) (os.FileInfo, error) {
		if name == poPath {
			return nil, poStatErr
		}
		return origStat(name)
	}
	if _, err := StatusReport(Options{
		ModulesPath:  root,
		Modules:      []string{"demo"},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	}); err == nil || !strings.Contains(err.Error(), "po path stat boom") {
		t.Fatalf("po stat: %v", err)
	}
}

func TestCheckPotDirtyDefaultKindAndUnreadablePot(t *testing.T) {
	root := t.TempDir()
	moduleRoot := filepath.Join(root, "demo")
	serviceDir := filepath.Join(moduleRoot, "web")
	i18nDir := filepath.Join(moduleRoot, "i18n")
	if err := os.MkdirAll(serviceDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(serviceDir, "a.ts"), []byte(`export const x = _t('Live', { scope: 'web/a@title' });`), 0o644); err != nil {
		t.Fatal(err)
	}
	potPath := filepath.Join(i18nDir, "demo.pot")
	if err := os.WriteFile(potPath, []byte(`msgctxt "web/a@title"
msgid "Live"
msgstr ""
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(`msgctxt "web/a@title"
msgid "Live"
msgstr "在线"
`), 0o644); err != nil {
		t.Fatal(err)
	}

	orig := extractModuleFn
	t.Cleanup(func() { extractModuleFn = orig })
	extractModuleFn = func(moduleRoot, moduleName string, _ map[string]string, writePot bool) (*extract.ModuleResult, error) {
		if writePot {
			t.Fatal("unexpected writePot in status check")
		}
		return &extract.ModuleResult{
			ModuleName: moduleName,
			Entries: []extract.PotEntry{{
				Msgctxt: "web/a@title",
				Msgid:   "Stale",
				Kind:    "",
			}},
		}, nil
	}
	report, err := StatusReport(Options{ModulesPath: root, Modules: []string{"demo"}, Lang: "zh_CN"})
	if err != nil {
		t.Fatalf("StatusReport: %v", err)
	}
	foundDirty := false
	for _, issue := range report.Issues {
		if issue.Kind == IssuePotDirty && issue.Src == "Stale" {
			foundDirty = true
		}
	}
	if !foundDirty {
		t.Fatalf("expected pot-dirty for default kind entry, got %#v", report.Issues)
	}

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		return
	}
	if err := os.Chmod(potPath, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(potPath, 0o644) })
	if _, readErr := os.ReadFile(potPath); readErr == nil {
		t.Skip("filesystem ignores mode 000 for pot")
	}
	if _, err := StatusReport(Options{ModulesPath: root, Modules: []string{"demo"}, Lang: "zh_CN"}); err == nil || !(errors.Is(err, fs.ErrPermission) || strings.Contains(err.Error(), "demo.pot")) {
		t.Fatalf("unreadable pot during pot-dirty: %v", err)
	}
}
