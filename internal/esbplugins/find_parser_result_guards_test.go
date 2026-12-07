// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esbplugins

import (
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestFindParserResultByPath_EmptyAndMiss(t *testing.T) {
	t.Parallel()
	plugin := &BasePlugin{
		ParserResults: []*parser.ParserResult{
			{Path: "a.ts", RawContent: "a"},
			{Path: "b.ts", RawContent: "b"},
		},
	}
	if got := plugin.FindParserResultByPath(""); got != nil {
		t.Fatalf("empty path = %#v", got)
	}
	if got := plugin.FindParserResultByPath("missing.ts"); got != nil {
		t.Fatalf("miss = %#v", got)
	}
	if got := plugin.FindParserResultByPath("b.ts"); got == nil || got.RawContent != "b" {
		t.Fatalf("linear hit = %#v", got)
	}

	plugin.rebuildParserResultsByPath()
	if got := plugin.FindParserResultByPath("a.ts"); got == nil || got.RawContent != "a" {
		t.Fatalf("index hit = %#v", got)
	}
	if got := plugin.FindParserResultByPath("missing.ts"); got != nil {
		t.Fatalf("index miss = %#v", got)
	}
}
