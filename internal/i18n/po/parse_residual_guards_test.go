// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package po

import (
	"errors"
	"io"
	"strings"
	"testing"
)

type brokenScannerReader struct {
	line string
}

func (r *brokenScannerReader) Read(p []byte) (int, error) {
	if len(r.line) == 0 {
		return 0, errors.New("read failed")
	}
	n := copy(p, r.line)
	r.line = ""
	return n, nil
}

func TestParseResidualBranches(t *testing.T) {
	t.Parallel()

	if _, err := Parse(strings.NewReader("\n\nmsgid \"solo\"\nmsgstr \"1\"\n")); err != nil {
		t.Fatalf("blank-only prefix: %v", err)
	}

	src := `# translator note
#~ msgctxt "old"
#~ msgid "gone"
msgctxt "web/a@t"
msgid "Hi"
msgstr ""
`
	entries, err := Parse(strings.NewReader(src))
	if err != nil || len(entries) != 2 || !entries[0].Obsolete || entries[1].Msgid != "Hi" {
		t.Fatalf("comment/obsolete flush: entries=%#v err=%v", entries, err)
	}

	obsoleteComment := `#~ # translator obsolete
msgctxt "solo"
msgid "one"
msgstr "1"
`
	entries, err = Parse(strings.NewReader(obsoleteComment))
	if err != nil || len(entries) != 1 || !entries[0].Obsolete {
		t.Fatalf("obsolete comment flag: %#v err=%v", entries, err)
	}

	src2 := `msgid "first"
msgstr "1"
#~ msgctxt "b"
msgid "two"
msgstr "2"
`
	entries, err = Parse(strings.NewReader(src2))
	if err != nil || len(entries) != 2 || entries[1].Msgid != "two" || !entries[1].Obsolete {
		t.Fatalf("obsolete msgctxt transition: %#v err=%v", entries, err)
	}

	src3 := `msgctxt "long"
" continued"
msgid "x"
msgstr "y"
`
	entries, err = Parse(strings.NewReader(src3))
	if err != nil || len(entries) != 1 || entries[0].Msgctxt != "long continued" {
		t.Fatalf("msgctxt continuation: %#v err=%v", entries, err)
	}

	if _, err := Parse(strings.NewReader("!!!\n")); err == nil || !strings.Contains(err.Error(), "unsupported po line") {
		t.Fatalf("unsupported line: %v", err)
	}

	if _, err := Parse(io.MultiReader(strings.NewReader("msgid \"a\"\n"), &brokenScannerReader{line: "msgstr \"b\"\n"})); err == nil {
		t.Fatal("expected scanner read error")
	}
}

type failReader struct{}

func (failReader) Read([]byte) (int, error) { return 0, errors.New("read failed") }