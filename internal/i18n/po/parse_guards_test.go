// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package po

import (
	"strings"
	"testing"
)

func TestParseConsecutiveMsgctxtAndMsgidFlush(t *testing.T) {
	src := `msgctxt "a"
msgid "One"
msgstr "1"
msgctxt "b"
msgid "Two"
msgstr "2"
`
	entries, err := Parse(strings.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 || entries[0].Msgid != "One" || entries[1].Msgid != "Two" {
		t.Fatalf("msgctxt flush: %#v", entries)
	}

	// Second msgid without blank line while state is msgid (not msgctxt) flushes first.
	src2 := `msgid "First"
msgstr "1"
msgid "Second"
msgstr "2"
`
	entries, err = Parse(strings.NewReader(src2))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 || entries[0].Msgid != "First" || entries[1].Msgid != "Second" {
		t.Fatalf("msgid flush: %#v", entries)
	}
}

func TestParseObsoleteMarkersOnFlush(t *testing.T) {
	src := `#~ msgctxt "old"
#~ msgid "Gone"
#~ msgstr "没了"
#~ msgid "AlsoGone"
#~ msgstr "也没了"
`
	entries, err := Parse(strings.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) < 2 {
		t.Fatalf("entries=%#v", entries)
	}
	for _, e := range entries {
		if !e.Obsolete {
			t.Fatalf("expected obsolete: %+v", e)
		}
	}
	if entries[0].Msgid != "Gone" || entries[1].Msgid != "AlsoGone" {
		t.Fatalf("obsolete flush order: %#v", entries)
	}
}

func TestParseMsgidPluralThenContinue(t *testing.T) {
	src := `msgctxt "a"
msgid "one"
msgid_plural "many"
msgstr[0] "一"
msgstr[1] "多"

msgctxt "b"
msgid "solo"
msgstr "单"
`
	entries, err := Parse(strings.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 {
		t.Fatalf("entries=%#v", entries)
	}
	if entries[0].Msgid != "one" || entries[1].Msgid != "solo" {
		t.Fatalf("plural then next: %#v", entries)
	}
}
