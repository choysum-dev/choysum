// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"testing"
)

func TestParseTSTreeAbsPathSeam(t *testing.T) {
	prev := filepathAbsForParseTSTreeFn
	t.Cleanup(func() { filepathAbsForParseTSTreeFn = prev })
	filepathAbsForParseTSTreeFn = func(string) (string, error) {
		return "", errors.New("abs boom")
	}
	if _, err := ParseTSTree(context.Background(), "relative.ts", "export {}\n"); err == nil || !strings.Contains(err.Error(), "abs boom") {
		t.Fatalf("abs err = %v", err)
	}
}

func TestParseTranslateBindingsShortMatchSeam(t *testing.T) {
	prev := translateBindingsMatchIndicesFn
	t.Cleanup(func() { translateBindingsMatchIndicesFn = prev })
	translateBindingsMatchIndicesFn = func(*regexp.Regexp, string) [][]int {
		return [][]int{{0, 1}, {0, 1, 2, 3}}
	}
	if got := ParseTranslateBindings(`const { _t } = createTranslate('m')`); len(got) != 0 {
		t.Fatalf("bindings = %#v", got)
	}
}

func TestParseFactoryStringOptionBacktick(t *testing.T) {
	if got := parseFactoryStringOption("scope: `manual`", referenceScopePattern); got != "manual" {
		t.Fatalf("backtick scope = %q", got)
	}
	if got := parseFactoryStringOption("scope: bad", referenceScopePattern); got != "" {
		t.Fatalf("bad scope = %q", got)
	}
}
