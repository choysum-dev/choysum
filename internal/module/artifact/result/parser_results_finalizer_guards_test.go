// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package result

import (
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestParserResultsFinalizerClearsStoredResults(t *testing.T) {
	t.Parallel()

	br := &BuildResult{}
	WithParserResults(br, []*parser.ParserResult{{Path: "finalizer.ts"}})
	if ParserResults(br) == nil {
		t.Fatal("expected stored parser results before finalizer")
	}

	parserResultsFinalizer(br)

	if ParserResults(br) != nil {
		t.Fatal("expected parser results cleared after finalizer")
	}
	if _, ok := buildResultFinalizers.Load(br); ok {
		t.Fatal("expected finalizer marker removed")
	}
}