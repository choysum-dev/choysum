// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package result

import (
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestParserResultsRejectsUnexpectedStoredType(t *testing.T) {
	t.Parallel()

	br := &BuildResult{}
	parserResultsByBuildResult.Store(br, "not-a-parser-slice")
	t.Cleanup(func() {
		parserResultsByBuildResult.Delete(br)
		buildResultFinalizers.Delete(br)
	})

	if got := ParserResults(br); got != nil {
		t.Fatalf("ParserResults() = %#v, want nil for unexpected stored type", got)
	}

	// Restoring a real slice should succeed after the bad entry.
	want := []*parser.ParserResult{{Path: "ok.ts"}}
	SetParserResults(br, want)
	got := ParserResults(br)
	if len(got) != 1 || got[0] != want[0] {
		t.Fatalf("ParserResults after restore = %#v", got)
	}
}
