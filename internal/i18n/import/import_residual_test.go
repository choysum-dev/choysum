// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package i18nimport_test

import (
	"os"
	"path/filepath"
	"testing"

	i18nimport "github.com/choysum-dev/choysum/internal/i18n/import"
	"github.com/choysum-dev/choysum/internal/i18n/store"
)

func TestImportModuleI18nDir_MissingDirNoOp(t *testing.T) {
	rs := newTestScope(t)
	reg := store.NewRegistry(rs)
	if err := i18nimport.ImportModuleI18nDir(rs, reg, "auth", "auth", t.TempDir()); err != nil {
		t.Fatalf("missing i18n dir: %v", err)
	}
}

func TestImportModuleI18nDir_MultiLanguage(t *testing.T) {
	rs := newTestScope(t)
	reg := store.NewRegistry(rs)
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	zh := `msgctxt "web/a@title"
msgid "Hello"
msgstr "你好"
`
	en := `msgctxt "web/a@title"
msgid "Hello"
msgstr "Hello"
`
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(zh), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "en_US.po"), []byte(en), 0o644); err != nil {
		t.Fatal(err)
	}
	// non-po should be ignored
	if err := os.WriteFile(filepath.Join(i18nDir, "notes.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := i18nimport.ImportModuleI18nDir(rs, reg, "auth", "auth", root); err != nil {
		t.Fatalf("ImportModuleI18nDir: %v", err)
	}
}

func TestParsePoTerms_NilMsgstrBranch(t *testing.T) {
	t.Parallel()
	// Empty msgstr still yields a term with empty value (exercises msgstrValue non-nil path).
	terms, _, _ := i18nimport.ParsePoTerms([]byte(`
msgctxt "web/a@title"
msgid "Empty"
msgstr ""
`))
	if len(terms) != 1 || terms[0].Value != "" {
		t.Fatalf("terms=%#v", terms)
	}
}