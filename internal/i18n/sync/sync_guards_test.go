// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package sync

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/i18n/po"
)

func TestSyncModulePoParseErrorsAndSkipEmptyMsgctxt(t *testing.T) {
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte("msgid \"x\"\n@@@\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := SyncModulePo(root, "demo", "zh_CN"); err == nil || !strings.Contains(err.Error(), "parse pot") {
		t.Fatalf("parse pot: %v", err)
	}

	pot := `msgid ""
msgstr ""

msgid "NoCtxt"
msgstr ""

msgctxt "web/a@title"
msgid "Hello"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte("msgid \"x\"\n@@@\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := SyncModulePo(root, "demo", "zh_CN"); err == nil || !strings.Contains(err.Error(), "parse po") {
		t.Fatalf("parse po: %v", err)
	}

	if err := os.Remove(filepath.Join(i18nDir, "zh_CN.po")); err != nil {
		t.Fatal(err)
	}
	result, err := SyncModulePo(root, "demo", "zh_CN")
	if err != nil {
		t.Fatalf("SyncModulePo: %v", err)
	}
	if result.Added != 1 {
		t.Fatalf("empty-msgctxt pot entry should be skipped; Added=%d result=%+v", result.Added, result)
	}
	raw, err := os.ReadFile(result.PoPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `msgid "NoCtxt"`) {
		t.Fatalf("NoCtxt without msgctxt should not be synced:\n%s", raw)
	}
}

func TestSyncModulePoKeepsFuzzyWhenMsgstrEmpty(t *testing.T) {
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	pot := `msgctxt "web/a@title"
msgid "Hello"
msgstr ""
`
	oldPo := `msgid ""
msgstr "Language: zh_CN\n"

#, fuzzy
msgctxt "web/a@title"
msgid "Hello"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}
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
	entries, err := po.Parse(strings.NewReader(string(raw)))
	if err != nil {
		t.Fatal(err)
	}
	foundFuzzy := false
	for _, e := range entries {
		if e.Msgctxt == "web/a@title" {
			for _, f := range e.Flags {
				if f == "fuzzy" {
					foundFuzzy = true
				}
			}
		}
	}
	if !foundFuzzy {
		t.Fatalf("empty msgstr should keep fuzzy flags:\n%s", raw)
	}
	if result.Kept != 1 {
		t.Fatalf("Kept=%d", result.Kept)
	}
}

func TestWithoutFlagAndUnreadablePoPath(t *testing.T) {
	if got := withoutFlag([]string{"fuzzy", "python-format"}, "fuzzy"); len(got) != 1 || got[0] != "python-format" {
		t.Fatalf("withoutFlag = %#v", got)
	}
	if got := withoutFlag(nil, "fuzzy"); len(got) != 0 {
		t.Fatalf("nil flags = %#v", got)
	}

	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	pot := `msgctxt "a@t"
msgid "Hi"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}
	poPath := filepath.Join(i18nDir, "zh_CN.po")
	if err := os.WriteFile(poPath, []byte(`msgid ""
msgstr ""
`), 0o644); err != nil {
		t.Fatal(err)
	}
	// Make the po file a directory so os.ReadFile fails with a non-IsNotExist error.
	if err := os.Remove(poPath); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(poPath, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := SyncModulePo(root, "demo", "zh_CN"); err == nil || !strings.Contains(err.Error(), "zh_CN.po") {
		t.Fatalf("po path that is a directory: %v", err)
	}
}

func TestAppendMissingAsObsoleteSkipsHeaderEntry(t *testing.T) {
	t.Parallel()
	header := po.Entry{Msgid: "", Msgstr: "Language: zh_CN\n"}
	byKey := map[string]po.Entry{
		header.Key(): header,
		"x":            {Msgctxt: "a", Msgid: "gone", Msgstr: "old"},
	}
	out, n := appendMissingAsObsolete(byKey, map[string]struct{}{"active": {}}, nil)
	if n != 1 || len(out) != 1 || !out[0].Obsolete {
		t.Fatalf("obsolete=%d out=%#v", n, out)
	}
}

func TestSyncModulePoMkdirAndWriteFailures(t *testing.T) {
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(`msgctxt "a@t"
msgid "Hi"
msgstr ""
`), 0o644); err != nil {
		t.Fatal(err)
	}

	origMkdir := syncMkdirAll
	t.Cleanup(func() { syncMkdirAll = origMkdir })
	syncMkdirAll = func(string, os.FileMode) error { return os.ErrPermission }
	if _, err := SyncModulePo(root, "demo", "zh_CN"); !errors.Is(err, os.ErrPermission) {
		t.Fatalf("mkdir: %v", err)
	}

	syncMkdirAll = origMkdir
	origWrite := syncWritePO
	t.Cleanup(func() { syncWritePO = origWrite })
	syncWritePO = func(io.Writer, []po.Entry) error { return os.ErrInvalid }
	if _, err := SyncModulePo(root, "demo", "zh_CN"); !errors.Is(err, os.ErrInvalid) {
		t.Fatalf("write: %v", err)
	}
}

func TestSyncModulePoWriteDenied(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("chmod denial not reliable here")
	}
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(`msgctxt "a@t"
msgid "Hi"
msgstr ""
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(i18nDir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(i18nDir, 0o755) })
	f, err := os.Create(filepath.Join(i18nDir, "probe.po"))
	if err == nil {
		_ = f.Close()
		t.Skip("filesystem ignores mode 0555")
	}
	if _, err := SyncModulePo(root, "demo", "zh_CN"); err == nil || !(strings.Contains(err.Error(), "zh_CN.po") || strings.Contains(err.Error(), "permission denied") || errors.Is(err, fs.ErrPermission)) {
		t.Fatalf("unwritable i18n dir Create: %v", err)
	}
}
