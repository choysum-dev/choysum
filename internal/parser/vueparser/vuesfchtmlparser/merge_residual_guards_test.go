// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vuesfchtmlparser

import (
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/antchfx/htmlquery"
	"golang.org/x/net/html"
)

func TestApplyXPathGuardsAndMultiInsertPaths(t *testing.T) {
	source, _ := htmlquery.Parse(strings.NewReader(`<template><div id="root"><p id="target">x</p></div></template>`))
	template, _ := htmlquery.Parse(strings.NewReader(`<template>
<xpath position="after"><span/></xpath>
<xpath expr="//*[@id='target']" position="after"><span id="a"/><span id="b"/><span id="c"/></xpath>
</template>`))
	merged, err := ApplyXPathToTemplate(htmlquery.FindOne(source, "//template"), htmlquery.FindOne(template, "//template"))
	if err != nil {
		t.Fatalf("merge: %v", err)
	}
	rendered, err := RenderVueSfcFromHtmlNode(merged)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(rendered, `id="a"`) || !strings.Contains(rendered, `id="b"`) {
		t.Fatalf("rendered = %q", rendered)
	}

	detached := &html.Node{Type: html.ElementNode, Data: "p"}
	xn := &html.Node{Type: html.ElementNode, Data: "xpath"}
	xn.AppendChild(&html.Node{Type: html.ElementNode, Data: "span"})
	if err := applyBefore(detached, xn); err == nil {
		t.Fatal("before without parent")
	}
	if err := applyAfter(detached, xn); err == nil {
		t.Fatal("after without parent")
	}
	if err := applyReplace(detached, xn); err == nil {
		t.Fatal("replace without parent")
	}

	root := &html.Node{Type: html.ElementNode, Data: "div"}
	child := &html.Node{Type: html.ElementNode, Data: "p", Parent: root}
	root.FirstChild = child
	root.LastChild = child
	inside := &html.Node{Type: html.ElementNode, Data: "xpath"}
	inside.AppendChild(&html.Node{Type: html.ElementNode, Data: "em"})
	if err := applyInside(child, inside); err != nil {
		t.Fatal(err)
	}

	parent := &html.Node{Type: html.ElementNode, Data: "div"}
	target := &html.Node{Type: html.ElementNode, Data: "p", Parent: parent, Attr: []html.Attribute{{Key: "class", Val: "old"}}}
	parent.FirstChild = target
	parent.LastChild = target
	replace := &html.Node{Type: html.ElementNode, Data: "xpath"}
	replace.AppendChild(&html.Node{Type: html.ElementNode, Data: "strong"})
	replace.AppendChild(&html.Node{Type: html.ElementNode, Data: "em"})
	if err := applyReplace(target, replace); err != nil {
		t.Fatal(err)
	}
	attr := &html.Node{Type: html.ElementNode, Data: "xpath", Attr: []html.Attribute{
		{Key: "attr-name", Val: "class"}, {Key: "attr-value", Val: "new"},
	}}
	if err := applyAttributes(target, attr); err != nil {
		t.Fatal(err)
	}
	if target.Attr[0].Val != "new" {
		t.Fatalf("attr = %#v", target.Attr)
	}
	if err := applyAttributes(target, &html.Node{Type: html.ElementNode, Data: "xpath", Attr: []html.Attribute{{Key: "attr-name", Val: "id"}}}); err == nil {
		t.Fatal("missing attr value")
	}
}

func TestApplyXPathQueryErrorsViaHook(t *testing.T) {
	source, _ := htmlquery.Parse(strings.NewReader(`<template><div/></template>`))
	template, _ := htmlquery.Parse(strings.NewReader(`<template><xpath expr="//*[@id='x']" position="after"><span/></xpath></template>`))
	prev := htmlQueryAllFn
	t.Cleanup(func() { htmlQueryAllFn = prev })
	htmlQueryAllFn = func(doc *html.Node, expr string) ([]*html.Node, error) {
		if strings.Contains(expr, "xpath") && strings.Contains(expr, "translate") {
			return nil, errors.New("template query boom")
		}
		if strings.Contains(expr, "@id='x'") {
			return nil, errors.New("dest query boom")
		}
		return htmlquery.QueryAll(doc, expr)
	}
	_, err := ApplyXPathToTemplate(htmlquery.FindOne(source, "//template"), htmlquery.FindOne(template, "//template"))
	if err == nil || !strings.Contains(err.Error(), "template query boom") {
		t.Fatalf("template query err = %v", err)
	}
	htmlQueryAllFn = func(doc *html.Node, expr string) ([]*html.Node, error) {
		if strings.Contains(expr, "@id='x'") {
			return nil, errors.New("dest query boom")
		}
		return htmlquery.QueryAll(doc, expr)
	}
	_, err = ApplyXPathToTemplate(htmlquery.FindOne(source, "//template"), htmlquery.FindOne(template, "//template"))
	if err == nil || !strings.Contains(err.Error(), "dest query boom") {
		t.Fatalf("dest query err = %v", err)
	}
}

func TestRenderVueSfcPropagatesRenderError(t *testing.T) {
	prev := renderNodeFn
	t.Cleanup(func() { renderNodeFn = prev })
	renderNodeFn = func(w io.Writer, n *html.Node) error {
		return errors.New("render boom")
	}
	root := &html.Node{Type: html.ElementNode, Data: "root"}
	root.AppendChild(&html.Node{Type: html.TextNode, Data: "x"})
	if _, err := RenderVueSfcFromHtmlNode(root); err == nil {
		t.Fatal("expected render error")
	}
}

func TestApplyAfterLinksMiddleNodesAndParseHTMLTokenizerError(t *testing.T) {
	parent := &html.Node{Type: html.ElementNode, Data: "div"}
	target := &html.Node{Type: html.ElementNode, Data: "p", Parent: parent}
	next := &html.Node{Type: html.ElementNode, Data: "section", Parent: parent, PrevSibling: target}
	target.NextSibling = next
	parent.FirstChild = target
	parent.LastChild = next
	xpath := &html.Node{Type: html.ElementNode, Data: "xpath"}
	for _, tag := range []string{"a", "b", "c"} {
		xpath.AppendChild(&html.Node{Type: html.ElementNode, Data: tag})
	}
	if err := applyAfter(target, xpath); err != nil {
		t.Fatal(err)
	}

	prev := tokenizerNonEOFErrFn
	t.Cleanup(func() { tokenizerNonEOFErrFn = prev })
	tokenizerNonEOFErrFn = func(*casePreservingTokenizer) error {
		return errors.New("tokenizer boom")
	}
	_, err := parseWithCaseSensitive(strings.NewReader("<div></div>"))
	if err == nil || !strings.Contains(err.Error(), "tokenizer boom") {
		t.Fatalf("tokenizer err = %v", err)
	}
}

func TestTokenizerFinalErrFnDefaultDelegatesToTokenizer(t *testing.T) {
	z := newCasePreservingTokenizer(strings.NewReader(""))
	for z.Next() != html.ErrorToken {
	}
	if err := tokenizerFinalErrFn(z); err != io.EOF {
		t.Fatalf("default final err = %v", err)
	}
}

func TestParseWithCaseSensitiveFinalTokenizerError(t *testing.T) {
	prevEOF := tokenizerErrIsEOFFn
	prevFinal := tokenizerFinalErrFn
	t.Cleanup(func() {
		tokenizerErrIsEOFFn = prevEOF
		tokenizerFinalErrFn = prevFinal
	})
	tokenizerErrIsEOFFn = func(error) bool { return false }
	tokenizerFinalErrFn = func(z *casePreservingTokenizer) error {
		if z.Err() == nil {
			return errors.New("tokenizer final nil")
		}
		return z.Err()
	}
	_, err := parseWithCaseSensitive(strings.NewReader(""))
	if err != io.EOF {
		t.Fatalf("final tokenizer err = %v", err)
	}
}
