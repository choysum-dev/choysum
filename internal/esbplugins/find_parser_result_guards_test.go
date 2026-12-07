// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esbplugins

import (
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestFindParserResultByPath_EmptyAndMiss(t *testing.T) {
	t.Parallel()
	if got := (*BasePlugin)(nil).FindParserResultByPath("any.ts"); got != nil {
		t.Fatalf("nil receiver = %#v", got)
	}
	if got := (&BasePlugin{}).FindParserResultByPath("any.ts"); got != nil {
		t.Fatalf("nil ParserResults = %#v", got)
	}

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

	plugin.ParserResults = append(plugin.ParserResults, &parser.ParserResult{Path: "c.ts", RawContent: "c"})
	if got := plugin.FindParserResultByPath("c.ts"); got != nil {
		t.Fatalf("stale index must not see unindexed append: %#v", got)
	}
	plugin.rebuildParserResultsByPath()
	if got := plugin.FindParserResultByPath("c.ts"); got == nil || got.RawContent != "c" {
		t.Fatalf("rebuilt index miss for append = %#v", got)
	}
}
