// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vuesfchtmlparser

import (
	"errors"
	"strings"
	"testing"

	"golang.org/x/net/html"
)

type budgetWriter struct {
	remain int
}

func (w *budgetWriter) Write(p []byte) (int, error) {
	if w.remain <= 0 {
		return 0, errors.New("write boom")
	}
	if len(p) > w.remain {
		n := w.remain
		w.remain = 0
		return n, errors.New("write boom")
	}
	w.remain -= len(p)
	return len(p), nil
}

func TestRenderNodeReportsWriteErrors(t *testing.T) {
	text := &html.Node{Type: html.TextNode, Data: "hi"}
	comment := &html.Node{Type: html.CommentNode, Data: "note"}
	el := &html.Node{
		Type: html.ElementNode,
		Data: "span",
		Attr: []html.Attribute{{Key: "id", Val: "a"}},
	}
	el.AppendChild(&html.Node{Type: html.TextNode, Data: "x"})
	nodes := []*html.Node{text, comment, el}

	for _, n := range nodes {
		var full strings.Builder
		if err := renderNode(&full, n); err != nil {
			t.Fatalf("render %v: %v", n.Type, err)
		}
		limit := full.Len()
		saw := 0
		for remain := 0; remain < limit; remain++ {
			err := renderNode(&budgetWriter{remain: remain}, n)
			if err == nil {
				t.Fatalf("node %v remain %d of %d succeeded", n.Type, remain, limit)
			}
			if !strings.Contains(err.Error(), "write boom") {
				t.Fatalf("remain %d node %v: %v", remain, n.Type, err)
			}
			saw++
		}
		if saw != limit {
			t.Fatalf("node %v write failures = %d, want %d", n.Type, saw, limit)
		}
		if err := renderNode(&budgetWriter{remain: limit}, n); err != nil {
			t.Fatalf("node %v full budget: %v", n.Type, err)
		}
	}

	root := &html.Node{Type: html.ElementNode, Data: "root"}
	root.AppendChild(&html.Node{Type: html.TextNode, Data: "hi"})
	if _, err := RenderVueSfcFromHtmlNode(root); err != nil {
		t.Fatal(err)
	}
	if err := renderNode(&strings.Builder{}, &html.Node{Type: html.DoctypeNode, Data: "html"}); err != nil {
		t.Fatalf("doctype = %v", err)
	}
}

type boomReader struct{}

func (boomReader) Read([]byte) (int, error) { return 0, errors.New("read boom") }

func TestParseVueSfcToHtmlNodeReadError(t *testing.T) {
	_, _, _, err := ParseVueSfcToHtmlNode(boomReader{})
	if err == nil || !strings.Contains(err.Error(), "read boom") {
		t.Fatalf("read error = %v", err)
	}
}

func TestTagNameAndAttrOnTextToken(t *testing.T) {
	z := newCasePreservingTokenizer(strings.NewReader("hello"))
	if tt := z.Next(); tt != html.TextToken {
		t.Fatalf("token = %v", tt)
	}
	name, hasAttr := z.TagName()
	if name != nil || hasAttr {
		t.Fatalf("TagName = (%q, %v)", name, hasAttr)
	}
	key, val, more := z.TagAttr()
	if key != nil || val != nil || more {
		t.Fatalf("TagAttr = (%q, %q, %v)", key, val, more)
	}
}
