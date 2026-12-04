// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package result

import (
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestParserResultsStoreRoundTrip(t *testing.T) {
	t.Parallel()

	if WithParserResults(nil, nil) != nil {
		t.Fatal("nil BuildResult should stay nil")
	}
	if ParserResults(nil) != nil {
		t.Fatal("ParserResults(nil) should be nil")
	}
	AppendParserResult(nil, &parser.ParserResult{})
	SetParserResults(nil, nil)

	br := &BuildResult{}
	if got := WithParserResults(br, nil); got != br {
		t.Fatal("expected same BuildResult pointer")
	}
	if ParserResults(br) != nil {
		t.Fatal("nil parser slice should clear stored results")
	}

	first := &parser.ParserResult{Path: "a.ts"}
	second := &parser.ParserResult{Path: "b.ts"}
	SetParserResults(br, []*parser.ParserResult{first})
	got := ParserResults(br)
	if len(got) != 1 || got[0] != first {
		t.Fatalf("ParserResults after Set = %#v", got)
	}

	AppendParserResult(br, nil)
	got = ParserResults(br)
	if len(got) != 1 || got[0] != first {
		t.Fatalf("nil append should be no-op, got %#v", got)
	}

	AppendParserResult(br, second)
	got = ParserResults(br)
	if len(got) != 2 || got[0] != first || got[1] != second {
		t.Fatalf("ParserResults after Append = %#v", got)
	}

	// Clear again through WithParserResults(nil slice).
	if WithParserResults(br, nil); ParserResults(br) != nil {
		t.Fatal("expected clear after WithParserResults(..., nil)")
	}
}
