// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package sync

import (
	"bytes"
	"github.com/choysum-dev/choysum/internal/i18n/po"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSyncModulePoPreservesMsgstrAndObsoletes(t *testing.T) {
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}

	pot := `#
msgid ""
msgstr ""

#: web/a.ts:1
msgctxt "web/a@title"
msgid "Hello"
msgstr ""

#: web/a.ts:2
msgctxt "web/a@ok"
msgid "OK"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}

	oldPo := `#
msgid ""
msgstr "Language: zh_CN\n"

msgctxt "web/a@title"
msgid "Hello"
msgstr "你好"

msgctxt "web/a@gone"
msgid "Gone"
msgstr "已删除"
`
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(oldPo), 0o644); err != nil {
		t.Fatal(err)
	}

	result, err := SyncModulePo(root, "demo", "zh_CN")
	if err != nil {
		t.Fatalf("SyncModulePo: %v", err)
	}
	if result.Kept != 1 || result.Added != 1 || result.Obsoleted != 1 {
		t.Fatalf("unexpected counts: %+v", result)
	}

	raw, err := os.ReadFile(result.PoPath)
	if err != nil {
		t.Fatal(err)
	}
	entries, err := po.Parse(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}

	byKey := map[string]po.Entry{}
	for _, e := range entries {
		if po.IsHeader(e) {
			continue
		}
		byKey[e.Key()] = e
	}

	hello := byKey["web/a@title\x00Hello\x00literal"]
	if hello.Msgstr != "你好" || hello.Obsolete {
		t.Fatalf("Hello not preserved: %+v", hello)
	}
	ok := byKey["web/a@ok\x00OK\x00literal"]
	if ok.Msgstr != "" || ok.Obsolete {
		t.Fatalf("OK should be new empty: %+v", ok)
	}
	gone := byKey["web/a@gone\x00Gone\x00literal"]
	if !gone.Obsolete || gone.Msgstr != "已删除" {
		t.Fatalf("Gone should be obsolete with msgstr: %+v", gone)
	}
	if !strings.Contains(string(raw), "#~") {
		t.Fatalf("expected obsolete markers in:\n%s", raw)
	}
}

func TestSyncModulePoCreatesDefaultHeaderWhenPoMissing(t *testing.T) {
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	pot := `msgid ""
msgstr ""

msgctxt "web/a@title"
msgid "Hello"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}

	result, err := SyncModulePo(root, "demo", "en_US")
	if err != nil {
		t.Fatalf("SyncModulePo: %v", err)
	}
	raw, err := os.ReadFile(result.PoPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "Language: en_US") {
		t.Fatalf("expected default header language, got:\n%s", raw)
	}
	if result.Added != 1 || result.Kept != 0 {
		t.Fatalf("unexpected counts: %+v", result)
	}
}

func TestSyncModulePoStripsFuzzyWhenMsgstrPreserved(t *testing.T) {
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	pot := `msgctxt "web/a@title"
msgid "Hello"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}
	oldPo := `msgid ""
msgstr "Language: zh_CN\n"

#, fuzzy
msgctxt "web/a@title"
msgid "Hello"
msgstr "你好"
`
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(oldPo), 0o644); err != nil {
		t.Fatal(err)
	}

	result, err := SyncModulePo(root, "demo", "zh_CN")
	if err != nil {
		t.Fatalf("SyncModulePo: %v", err)
	}
	raw, err := os.ReadFile(result.PoPath)
	if err != nil {
		t.Fatal(err)
	}
	entries, err := po.Parse(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("parse synced po: %v", err)
	}
	var hello *po.Entry
	for i := range entries {
		e := &entries[i]
		if e.Msgctxt == "web/a@title" && e.Msgid == "Hello" {
			hello = e
			break
		}
	}
	if hello == nil {
		t.Fatalf("missing Hello entry in synced po:\n%s", raw)
	}
	if hello.Msgstr != "你好" {
		t.Fatalf("preserved msgstr = %q, want 你好", hello.Msgstr)
	}
	for _, flag := range hello.Flags {
		if flag == "fuzzy" {
			t.Fatalf("fuzzy flag should be stripped when msgstr kept: flags=%v", hello.Flags)
		}
	}
	if result.Kept != 1 {
		t.Fatalf("Kept=%d", result.Kept)
	}
}

func TestSyncModulePoValidationErrors(t *testing.T) {
	if _, err := SyncModulePo(t.TempDir(), "m", ""); err == nil || !strings.Contains(err.Error(), "lang code") {
		t.Fatalf("empty lang: %v", err)
	}
	if _, err := SyncModulePo(t.TempDir(), "m", "bad lang"); err == nil || !strings.Contains(err.Error(), "invalid lang") {
		t.Fatalf("invalid lang: %v", err)
	}
	if _, err := SyncModulePo(t.TempDir(), "m", "zh_CN"); err == nil || !strings.Contains(err.Error(), "read pot") {
		t.Fatalf("missing pot: %v", err)
	}
}

func TestSyncModulePoDerivesModuleNameFromRoot(t *testing.T) {
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// pot filename must match basename when moduleName is empty
	pot := `msgctxt "a@b"
msgid "x"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, filepath.Base(root)+".pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}
	result, err := SyncModulePo(root, "", "zh_CN")
	if err != nil {
		t.Fatalf("SyncModulePo with empty module name: %v", err)
	}
	wantSuffix := filepath.Join("i18n", "zh_CN.po")
	if !strings.HasSuffix(result.PoPath, wantSuffix) {
		t.Fatalf("PoPath=%q, want suffix %q", result.PoPath, wantSuffix)
	}
	raw, err := os.ReadFile(result.PoPath)
	if err != nil {
		t.Fatalf("synced po missing: %v", err)
	}
	if !strings.Contains(string(raw), `msgctxt "a@b"`) || !strings.Contains(string(raw), `msgid "x"`) {
		t.Fatalf("derived pot entry missing from po:\n%s", raw)
	}
}
