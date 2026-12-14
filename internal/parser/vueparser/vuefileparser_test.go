// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

// Hook-mutating tests in this file run serially (no t.Parallel).

import (
	"errors"
	"io"
	"strings"
	"testing"

	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"
	"github.com/choysum-dev/choysum/internal/parser"
	"golang.org/x/net/html"
)

func TestVueFileParser_ParseScriptNodesAndComponentErrors(t *testing.T) {
	prevKind := parseTSGoCtxWithKindForVueParserFn
	prevComponent := parseVueComponentWithTSGoForFileFn
	prevSfc := parseVueSfcToHtmlNodeFn
	t.Cleanup(func() {
		parseTSGoCtxWithKindForVueParserFn = prevKind
		parseVueComponentWithTSGoForFileFn = prevComponent
		parseVueSfcToHtmlNodeFn = prevSfc
	})

	parseTSGoCtxWithKindForVueParserFn = func(map[string]string, string, string, tscore.ScriptKind, bool) (*tsParseCtx, error) {
		return nil, errors.New("setup script failed")
	}
	scriptSetup := &html.Node{Type: html.ElementNode, Data: "script", Attr: []html.Attribute{{Key: "setup"}}}
	p := &vueFileParser{TsParser: &parser.TsParser{}}
	pr := &parser.ParserResult{Path: "Demo.vue", RawScriptSetupNode: scriptSetup}
	if err := p.parseScriptNodes(pr); err == nil || !strings.Contains(err.Error(), "setup script failed") {
		t.Fatalf("setup script err = %v", err)
	}

	parseTSGoCtxWithKindForVueParserFn = func(pathAlias map[string]string, path string, content string, kind tscore.ScriptKind, forced bool) (*tsParseCtx, error) {
		if strings.Contains(content, "setup") {
			return parseTSGoCtxWithKind(pathAlias, path, content, kind, forced)
		}
		return nil, errors.New("classic script failed")
	}
	script := &html.Node{Type: html.ElementNode, Data: "script"}
	pr = &parser.ParserResult{Path: "Demo.vue", RawScriptNode: script}
	if err := p.parseScriptNodes(pr); err == nil || !strings.Contains(err.Error(), "classic script failed") {
		t.Fatalf("classic script err = %v", err)
	}

	parseTSGoCtxWithKindForVueParserFn = prevKind
	parseVueComponentWithTSGoForFileFn = func(map[string]string, string, string) (*vueComponentTSGoResult, error) {
		return nil, errors.New("component tsgo failed")
	}
	pr = &parser.ParserResult{Path: "Demo.vue", RawScriptNode: script}
	if err := p.parseScriptNodes(pr); err == nil || !strings.Contains(err.Error(), "component tsgo failed") {
		t.Fatalf("component parse err = %v", err)
	}

	parseVueSfcToHtmlNodeFn = func(io.Reader) ([]*html.Node, *html.Node, []*html.Node, error) {
		return nil, nil, nil, errors.New("sfc failed")
	}
	p2 := &vueFileParser{TsParser: &parser.TsParser{Content: "<template></template>"}}
	if _, err := p2.parse(); err == nil || !strings.Contains(err.Error(), "sfc failed") {
		t.Fatalf("sfc err = %v", err)
	}
}

func TestVueFileParser_ParseScriptNodesErrorSurfacesOnParse(t *testing.T) {
	prev := parseTSGoCtxWithKindForVueParserFn
	prevSfc := parseVueSfcToHtmlNodeFn
	t.Cleanup(func() {
		parseTSGoCtxWithKindForVueParserFn = prev
		parseVueSfcToHtmlNodeFn = prevSfc
	})
	parseVueSfcToHtmlNodeFn = func(io.Reader) ([]*html.Node, *html.Node, []*html.Node, error) {
		script := &html.Node{Type: html.ElementNode, Data: "script", Attr: []html.Attribute{{Key: "setup"}}}
		child := &html.Node{Type: html.TextNode, Data: "export const x = 1\n"}
		script.AppendChild(child)
		return []*html.Node{script}, nil, nil, nil
	}
	parseTSGoCtxWithKindForVueParserFn = func(map[string]string, string, string, tscore.ScriptKind, bool) (*tsParseCtx, error) {
		return nil, errors.New("parse script nodes failed")
	}
	p := &vueFileParser{TsParser: &parser.TsParser{Content: "<template></template>\n<script setup>export const x = 1</script>"}}
	if _, err := p.parse(); err == nil || !strings.Contains(err.Error(), "parse script nodes failed") {
		t.Fatalf("parse err = %v", err)
	}
}

func TestVueFileParser_ParseReturnsScriptNodesError(t *testing.T) {
	prev := parseVueSfcToHtmlNodeFn
	prevKind := parseTSGoCtxWithKindForVueParserFn
	t.Cleanup(func() {
		parseVueSfcToHtmlNodeFn = prev
		parseTSGoCtxWithKindForVueParserFn = prevKind
	})
	parseVueSfcToHtmlNodeFn = func(io.Reader) ([]*html.Node, *html.Node, []*html.Node, error) {
		script := &html.Node{Type: html.ElementNode, Data: "script", Attr: []html.Attribute{{Key: "setup"}}}
		script.AppendChild(&html.Node{Type: html.TextNode, Data: "export const n = 1\n"})
		return []*html.Node{script}, nil, nil, nil
	}
	parseTSGoCtxWithKindForVueParserFn = func(map[string]string, string, string, tscore.ScriptKind, bool) (*tsParseCtx, error) {
		return nil, errors.New("full parse script failed")
	}
	p := &vueFileParser{TsParser: &parser.TsParser{Content: "<template></template><script setup></script>"}}
	if _, err := p.parse(); err == nil || !strings.Contains(err.Error(), "full parse script failed") {
		t.Fatalf("err = %v", err)
	}
}
