// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"

	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"
	"github.com/choysum-dev/choysum/internal/parser"
)

func TestTsParserSkipCompatPathsAndParseErrorSeam(t *testing.T) {
	rs := newVueParserTestScope()
	modules := runtimeOptionsFromScope(rs).modulesPath
	for _, rel := range []string{
		"core/client/store.ts",
		"core/service/orm/metadata/field.ts",
		"core/service/runtime/onchange/types.ts",
	} {
		p := &tsParser{
			TsParser:     &parser.TsParser{Path: filepath.Join(modules, filepath.FromSlash(rel)), Content: "not ts"},
			runtimeScope: rs,
		}
		res, err := p.parse()
		if err != nil || res == nil || res.Path != p.Path {
			t.Fatalf("%s parse = %v res=%#v", rel, err, res)
		}
	}

	prev := parseTSGoCtxForVueParserFn
	t.Cleanup(func() { parseTSGoCtxForVueParserFn = prev })
	parseTSGoCtxForVueParserFn = func(map[string]string, string, string) (*tsParseCtx, error) {
		return nil, errors.New("parse boom")
	}
	p := &tsParser{
		TsParser:     &parser.TsParser{Path: filepath.Join(modules, "demo/x.ts"), Content: "export const x = 1"},
		runtimeScope: rs,
	}
	if _, err := p.parse(); err == nil || !strings.Contains(err.Error(), "parse boom") {
		t.Fatalf("parse err = %v", err)
	}
}

func TestVueFileParserScriptBlockParseErrorSeam(t *testing.T) {
	prev := parseTSGoCtxWithKindForVueParserFn
	t.Cleanup(func() { parseTSGoCtxWithKindForVueParserFn = prev })
	parseTSGoCtxWithKindForVueParserFn = func(map[string]string, string, string, tscore.ScriptKind, bool) (*tsParseCtx, error) {
		return nil, errors.New("script parse boom")
	}
	p := &vueFileParser{TsParser: &parser.TsParser{}}
	pr := &parser.ParserResult{Path: "Demo.vue"}
	if err := p.parseScriptBlock("Demo.vue", "export const x = 1", pr); err == nil || !strings.Contains(err.Error(), "script parse boom") {
		t.Fatalf("err = %v", err)
	}
}
