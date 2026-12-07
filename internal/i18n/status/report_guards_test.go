// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package status

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestStatusReportSkipsBlankModuleAndSortsTies(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"alpha", "beta"} {
		i18nDir := filepath.Join(root, name, "i18n")
		if err := os.MkdirAll(i18nDir, 0o755); err != nil {
			t.Fatal(err)
		}
		pot := `msgid ""
msgstr ""

msgctxt "z@last"
msgid "Z"
msgstr ""

msgctxt "a@first"
msgid "A"
msgstr ""
`
		poBody := `msgid ""
msgstr ""

msgctxt "z@last"
msgid "Z"
msgstr ""

msgctxt "a@first"
msgid "A"
msgstr ""
`
		if err := os.WriteFile(filepath.Join(i18nDir, name+".pot"), []byte(pot), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(poBody), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	report, err := StatusReport(Options{
		ModulesPath:  root,
		Modules:      []string{"", "beta", "alpha", "  "},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	})
	if err != nil {
		t.Fatalf("StatusReport: %v", err)
	}
	if len(report.Issues) < 4 {
		t.Fatalf("expected missing issues across modules, got %#v", report.Issues)
	}
	// Sort ties: Module, then Kind, then Scope, then Src.
	for i := 1; i < len(report.Issues); i++ {
		prev, cur := report.Issues[i-1], report.Issues[i]
		if prev.Module > cur.Module {
			t.Fatalf("module order broken at %d: %#v then %#v", i, prev, cur)
		}
		if prev.Module != cur.Module {
			continue
		}
		if prev.Kind > cur.Kind {
			t.Fatalf("kind order broken at %d: %#v then %#v", i, prev, cur)
		}
		if prev.Kind != cur.Kind {
			continue
		}
		if prev.Scope > cur.Scope {
			t.Fatalf("scope order broken at %d: %#v then %#v", i, prev, cur)
		}
		if prev.Scope != cur.Scope {
			continue
		}
		if prev.Src > cur.Src {
			t.Fatalf("src order broken at %d: %#v then %#v", i, prev, cur)
		}
	}
}

func TestStatusReportPotParseAndObsoleteKeys(t *testing.T) {
	root := t.TempDir()
	moduleRoot := filepath.Join(root, "demo")
	i18nDir := filepath.Join(moduleRoot, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte("not a pot {{{"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(`msgctxt "a@t"
msgid "Hi"
msgstr "你好"
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := StatusReport(Options{
		ModulesPath:  root,
		Modules:      []string{"demo"},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	}); err == nil || !strings.Contains(err.Error(), "parse") {
		t.Fatalf("invalid pot: %v", err)
	}

	// Obsolete pot entries are ignored by loadPotKeys; active PO key becomes orphan.
	pot := `msgid ""
msgstr ""

#~ msgctxt "old@x"
#~ msgid "Gone"
#~ msgstr ""

msgctxt "a@live"
msgid "Live"
msgstr ""
`
	poBody := `msgid ""
msgstr ""

msgctxt "a@live"
msgid "Live"
msgstr "在线"

msgctxt "old@x"
msgid "Gone"
msgstr "没了"
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(poBody), 0o644); err != nil {
		t.Fatal(err)
	}
	report, err := StatusReport(Options{
		ModulesPath:  root,
		Modules:      []string{"demo"},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	})
	if err != nil {
		t.Fatalf("StatusReport: %v", err)
	}
	foundOrphan := false
	for _, issue := range report.Issues {
		if issue.Kind == IssueOrphan && issue.Src == "Gone" {
			foundOrphan = true
		}
	}
	if !foundOrphan {
		t.Fatalf("expected orphan for key only in obsolete pot history, got %#v", report.Issues)
	}
}

func TestStatusReportInvalidPoAndMissingPotEmptyLive(t *testing.T) {
	root := t.TempDir()
	moduleRoot := filepath.Join(root, "empty")
	i18nDir := filepath.Join(moduleRoot, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// No source terms and no pot → checkPotDirty returns nil (not pot-dirty).
	report, err := StatusReport(Options{
		ModulesPath: root,
		Modules:     []string{"empty"},
		Lang:        "zh_CN",
	})
	if err != nil {
		t.Fatalf("empty live+missing pot: %v", err)
	}
	if len(report.Issues) != 0 {
		t.Fatalf("expected clean, got %#v", report.Issues)
	}

	root2 := t.TempDir()
	i18n2 := filepath.Join(root2, "demo", "i18n")
	if err := os.MkdirAll(i18n2, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18n2, "demo.pot"), []byte(`msgctxt "a@t"
msgid "Hi"
msgstr ""
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18n2, "zh_CN.po"), []byte("msgid \"x\"\n@@@\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := StatusReport(Options{
		ModulesPath:  root2,
		Modules:      []string{"demo"},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	}); err == nil || !strings.Contains(err.Error(), "parse") {
		t.Fatalf("invalid po: %v", err)
	}
}

func TestStatusReportUnreadablePaths(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("chmod denial not reliable here")
	}
	root := t.TempDir()
	moduleRoot := filepath.Join(root, "demo")
	i18nDir := filepath.Join(moduleRoot, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(`msgctxt "a@t"
msgid "Hi"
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
	if err := os.Chmod(poPath, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(poPath, 0o644) })
	if _, readErr := os.ReadFile(poPath); readErr == nil {
		t.Skip("filesystem ignores mode 000")
	}
	if _, err := StatusReport(Options{
		ModulesPath:  root,
		Modules:      []string{"demo"},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	}); err == nil {
		t.Fatal("unreadable po should fail")
	}

	// Unreadable pot while SkipPotCheck=false surfaces via checkPotDirty extract or loadPotKeys.
	potPath := filepath.Join(i18nDir, "demo.pot")
	_ = os.Chmod(poPath, 0o644)
	if err := os.Chmod(potPath, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(potPath, 0o644) })
	if _, readErr := os.ReadFile(potPath); readErr == nil {
		t.Skip("filesystem ignores mode 000 for pot")
	}
	// With SkipPotCheck, loadPotKeys still reads pot for orphan detection.
	if _, err := StatusReport(Options{
		ModulesPath:  root,
		Modules:      []string{"demo"},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	}); err == nil {
		t.Fatal("unreadable pot should fail loadPotKeys")
	}
}

func TestStatusReportSortBySrcWithinSameScope(t *testing.T) {
	root := t.TempDir()
	i18nDir := filepath.Join(root, "demo", "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	pot := `msgctxt "same@scope"
msgid "B"
msgstr ""

msgctxt "same@scope"
msgid "A"
msgstr ""
`
	poBody := `msgctxt "same@scope"
msgid "B"
msgstr ""

msgctxt "same@scope"
msgid "A"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(poBody), 0o644); err != nil {
		t.Fatal(err)
	}
	report, err := StatusReport(Options{
		ModulesPath:  root,
		Modules:      []string{"demo"},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	missing := []Issue{}
	for _, issue := range report.Issues {
		if issue.Kind == IssueMissing {
			missing = append(missing, issue)
		}
	}
	if len(missing) != 2 || missing[0].Src != "A" || missing[1].Src != "B" {
		t.Fatalf("src sort within scope: %#v", missing)
	}
}

func TestEntryKeyAndSplitKeyGuards(t *testing.T) {
	if got := entryKey("scope", "src", ""); !strings.HasSuffix(got, "\x00literal") {
		t.Fatalf("empty kind default = %q", got)
	}
	if got := entryKey("scope", "src", "custom"); got != "scope\x00src\x00custom" {
		t.Fatalf("custom kind = %q", got)
	}
	scope, src := splitKey("only")
	if scope != "" || src != "only" {
		t.Fatalf("short key = %q %q", scope, src)
	}
	scope, src = splitKey("a\x00b\x00c")
	if scope != "a" || src != "b" {
		t.Fatalf("full key = %q %q", scope, src)
	}
}

func TestStatusReportExtractFailureSurfaces(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("chmod denial not reliable here")
	}
	root := t.TempDir()
	moduleRoot := filepath.Join(root, "demo")
	src := filepath.Join(moduleRoot, "service", "a.ts")
	i18nDir := filepath.Join(moduleRoot, "i18n")
	if err := os.MkdirAll(filepath.Dir(src), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(src, []byte(`_t('Hi', { scope: 'a@t' })`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(`msgid ""
msgstr ""
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(src, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(src, 0o644) })
	if _, readErr := os.ReadFile(src); readErr == nil {
		t.Skip("filesystem ignores mode 000")
	}
	if _, err := StatusReport(Options{
		ModulesPath: root,
		Modules:     []string{"demo"},
		Lang:        "zh_CN",
	}); err == nil || !strings.Contains(err.Error(), "extract") {
		t.Fatalf("extract failure: %v", err)
	}
}
