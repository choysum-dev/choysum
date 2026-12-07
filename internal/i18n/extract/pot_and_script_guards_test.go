// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package extract

import (
	"strings"
	"testing"
)

func TestWritePotSortTiesAndKindComment(t *testing.T) {
	var buf strings.Builder
	entries := []PotEntry{
		{Msgctxt: "a@x", Msgid: "Same", Kind: "z-kind", References: []string{"b.ts:1"}},
		{Msgctxt: "a@x", Msgid: "Same", Kind: "a-kind", References: []string{"a.ts:1"}},
		{Msgctxt: "a@x", Msgid: "Alpha", Kind: KindLiteral},
		{Msgctxt: "a@x", Msgid: "Beta", Kind: KindLiteral},
	}
	if err := WritePot(&buf, "demo", entries); err != nil {
		t.Fatalf("WritePot: %v", err)
	}
	out := buf.String()
	idxAlpha := strings.Index(out, `msgid "Alpha"`)
	idxBeta := strings.Index(out, `msgid "Beta"`)
	idxAKind := strings.Index(out, "#. kind: a-kind")
	idxZKind := strings.Index(out, "#. kind: z-kind")
	if idxAlpha < 0 || idxBeta < 0 || idxAlpha > idxBeta {
		t.Fatalf("msgid tie break Alpha before Beta:\n%s", out)
	}
	if idxAKind < 0 || idxZKind < 0 || idxAKind > idxZKind {
		t.Fatalf("kind tie break a-kind before z-kind:\n%s", out)
	}
	if strings.Contains(out, "#. kind: literal") {
		t.Fatalf("literal kind must not emit kind comment:\n%s", out)
	}
}

func TestDedupeOccurrencesDefaultKind(t *testing.T) {
	entries := DedupeOccurrences([]TermOccurrence{
		{Scope: "a@t", Src: "Hello", Kind: "", SourcePath: "a.ts", Line: 3},
		{Scope: "a@t", Src: "Hello", Kind: "", SourcePath: "b.ts", Line: 0},
	})
	if len(entries) != 1 {
		t.Fatalf("entries=%#v", entries)
	}
	if entries[0].Kind != KindLiteral {
		t.Fatalf("kind=%q", entries[0].Kind)
	}
	if len(entries[0].References) != 2 {
		t.Fatalf("refs=%#v", entries[0].References)
	}
	joined := strings.Join(entries[0].References, ",")
	if !strings.Contains(joined, "a.ts:3") || !strings.Contains(joined, "b.ts") {
		t.Fatalf("refs=%#v", entries[0].References)
	}
}

func TestCollectScriptCreateTranslateOptionsAndMismatch(t *testing.T) {
	src := `
const { _t } = createTranslate('wrong', { path: 'web/pages', location: 'Home' })
const title = _t('Welcome')
const { _t: t2 } = createTranslate('demo', { scope: 'manual.scope' })
t2('Scoped')
const plain = createTranslate('demo')
_t('Bare')
`
	terms, issues := CollectScript(CollectOptions{ModuleName: "demo", RelPath: "web/pages/Home.ts"}, src)
	foundMismatch := false
	for _, issue := range issues {
		if issue.Code == IssueModuleMismatch {
			foundMismatch = true
		}
	}
	if !foundMismatch {
		t.Fatalf("expected module mismatch, issues=%#v", issues)
	}
	bySrc := map[string]TermOccurrence{}
	for _, term := range terms {
		bySrc[term.Src] = term
	}
	if term, ok := bySrc["Welcome"]; !ok || term.Scope != "web/pages@Home" {
		t.Fatalf("path+location default scope = %#v", bySrc["Welcome"])
	}
	if term, ok := bySrc["Scoped"]; !ok || term.Scope != "manual.scope" {
		t.Fatalf("explicit factory scope = %#v", bySrc["Scoped"])
	}
	if _, ok := bySrc["Bare"]; !ok {
		t.Fatalf("bare _t missing: %#v", terms)
	}
}

func TestCollectScriptTranslateOptionsKindAndNonObject(t *testing.T) {
	src := `
_t('Labeled', { kind: 'field_label', scope: 'form@name' })
_t('PathOnly', { path: 'web/a', location: 'title' })
_t('SkipBad', { scope: dynamicScope })
_t('NoOpts', 42)
`
	terms, issues := CollectScript(CollectOptions{ModuleName: "demo", RelPath: "a.ts"}, src)
	bySrc := map[string]TermOccurrence{}
	for _, term := range terms {
		bySrc[term.Src] = term
	}
	if term, ok := bySrc["Labeled"]; !ok || term.Kind != "field_label" || term.Scope != "form@name" {
		t.Fatalf("kind option = %#v", bySrc["Labeled"])
	}
	if term, ok := bySrc["PathOnly"]; !ok || term.Scope != "web/a@title" {
		t.Fatalf("path/location = %#v", bySrc["PathOnly"])
	}
	// Non-literal scope value is ignored; auto path scope still applies for _t.
	if term, ok := bySrc["SkipBad"]; !ok || term.Scope != "a" {
		t.Fatalf("non-literal scope falls back to path: %#v", bySrc["SkipBad"])
	}
	if term, ok := bySrc["NoOpts"]; !ok || term.Kind != KindLiteral {
		t.Fatalf("non-object options = %#v issues=%#v", bySrc["NoOpts"], issues)
	}
}

func TestCollectScriptLtReferenceScopeBranches(t *testing.T) {
	src := `
const { _lt } = createTranslate('demo')
_lt('NeedsScope')
_lt('BadScope', { other: 'x' })
_lt('PathScope', { path: 'models', location: 'User' })
_lt('EmptyScope', { scope: '' })
`
	terms, issues := CollectScript(CollectOptions{ModuleName: "demo", RelPath: "a.ts"}, src)
	codes := map[string]int{}
	for _, issue := range issues {
		codes[issue.Code]++
	}
	if codes[IssueNonLiteralScope] < 2 {
		t.Fatalf("expected scope warnings, issues=%#v", issues)
	}
	found := false
	for _, term := range terms {
		if term.Src == "PathScope" && term.Scope == "models@User" {
			found = true
		}
	}
	if !found {
		t.Fatalf("path/location _lt scope missing: %#v", terms)
	}
}

func TestCollectScriptTemplateLiteralMsgid(t *testing.T) {
	src := "_t(`Hello`)\n_t(`Hi ${name}`)\n"
	terms, issues := CollectScript(CollectOptions{ModuleName: "demo", RelPath: "a.ts"}, src)
	found := false
	for _, term := range terms {
		if term.Src == "Hello" {
			found = true
		}
	}
	if !found {
		t.Fatalf("template literal msgid missing: %#v issues=%#v", terms, issues)
	}
}

func TestCollectScriptIdentifierCreateTranslateIgnored(t *testing.T) {
	src := `
const t = createTranslate('demo')
t('Nope')
const { _t: renamed } = createTranslate('demo')
renamed('Yes')
`
	terms, _ := CollectScript(CollectOptions{ModuleName: "demo", RelPath: "a.ts"}, src)
	for _, term := range terms {
		if term.Src == "Nope" {
			t.Fatalf("plain identifier binding must not register translate: %#v", terms)
		}
	}
	found := false
	for _, term := range terms {
		if term.Src == "Yes" {
			found = true
		}
	}
	if !found {
		t.Fatalf("renamed binding missing: %#v", terms)
	}
}
