// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later
//
// DRAFT for Wave F PR-F2 — copy into internal/i18n/status/status_residual_test.go.

package status

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStatusReportSkipPotCheckOnlyPoIssues(t *testing.T) {
	root := t.TempDir()
	moduleRoot := filepath.Join(root, "auth")
	i18nDir := filepath.Join(moduleRoot, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// PO with fuzzy empty translation triggers IssueFuzzy when source has no fuzzy need
	poBody := `msgid ""
msgstr "Language: zh_CN\n"

#, fuzzy
msgctxt "web/a@title"
msgid "Hello"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(poBody), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "auth.pot"), []byte(`msgctxt "web/a@title" msgid "Hello" msgstr ""`), 0o644); err != nil {
		t.Fatal(err)
	}

	report, err := StatusReport(Options{
		ModulesPath:  root,
		Modules:      []string{"auth"},
		Lang:         "zh_CN",
		SkipPotCheck: true,
	})
	if err != nil {
		t.Fatalf("StatusReport: %v", err)
	}
	foundFuzzy := false
	for _, issue := range report.Issues {
		if issue.Kind == IssueFuzzy {
			foundFuzzy = true
		}
	}
	if !foundFuzzy {
		t.Fatalf("expected fuzzy issue, got %#v", report.Issues)
	}
}

func TestStatusReportPotDirtyExtraPoKey(t *testing.T) {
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
	pot := `msgctxt "web/a@title"
msgid "Live"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}
	poBody := pot + `
msgctxt "web/a@orphan"
msgid "OnlyInPo"
msgstr "x"
`
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(poBody), 0o644); err != nil {
		t.Fatal(err)
	}

	report, err := StatusReport(Options{
		ModulesPath: root,
		Modules:     []string{"demo"},
		Lang:        "zh_CN",
	})
	if err != nil {
		t.Fatalf("StatusReport: %v", err)
	}
	if !strings.Contains(FormatText(report), "pot") && !strings.Contains(FormatText(report), "dirty") {
		// IssuePotDirty or orphan depending on pot sync semantics
		for _, issue := range report.Issues {
			if issue.Kind == IssuePotDirty || issue.Kind == IssueOrphan {
				return
			}
		}
		t.Fatalf("expected pot drift/orphan issue, got %#v", report.Issues)
	}
}

func TestExitCodeFuzzyAndMissing(t *testing.T) {
	code := ExitCode(&Report{Issues: []Issue{{Kind: IssueMissing}}})
	if code == 0 {
		t.Fatal("missing should be blocking")
	}
	code = ExitCode(&Report{Issues: []Issue{{Kind: IssueFuzzy}}})
	if code == 0 {
		t.Fatal("fuzzy should be blocking by default")
	}
}