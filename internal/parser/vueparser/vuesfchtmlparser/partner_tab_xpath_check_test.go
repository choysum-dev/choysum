// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vuesfchtmlparser

import (
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"

	"github.com/antchfx/htmlquery"
	"golang.org/x/net/html"
)

func TestPartnerDetailTabPanelsXPathMergesBankAndCommercial(t *testing.T) {
	_, thisFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	repoRoot := filepath.Clean(filepath.Join(filepath.Dir(thisFile), "../../../../"))

	extract := func(rel string) string {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(repoRoot, rel))
		if err != nil {
			t.Fatalf("read %s: %v", rel, err)
		}
		re := regexp.MustCompile(`(?s)<template>(.*)</template>`)
		m := re.FindSubmatch(b)
		if m == nil {
			t.Fatalf("no template in %s", rel)
		}
		return "<template>" + string(m[1]) + "</template>"
	}

	parseTpl := func(src string) *html.Node {
		t.Helper()
		doc, err := htmlquery.Parse(strings.NewReader(src))
		if err != nil {
			t.Fatalf("parse: %v", err)
		}
		n := htmlquery.FindOne(doc, "//template")
		if n == nil {
			t.Fatal("template node missing")
		}
		return n
	}

	base := parseTpl(extract("modules/partner/web/views/PartnerFormView.vue"))
	bank := parseTpl(extract("modules/partner_bank/web/views/PartnerFormView.vue"))
	comm := parseTpl(extract("modules/partner_commercial/web/views/PartnerFormView.vue"))

	mergedBank, err := ApplyXPathToTemplate(base, bank)
	if err != nil {
		t.Fatalf("bank xpath: %v", err)
	}
	outBank := htmlquery.OutputHTML(mergedBank, true)
	if !strings.Contains(outBank, `value="bank_accounts"`) {
		t.Fatalf("expected bank_accounts tab after bank merge, got:\n%s", outBank)
	}

	mergedBoth, err := ApplyXPathToTemplate(mergedBank, comm)
	if err != nil {
		t.Fatalf("commercial xpath: %v", err)
	}
	outBoth := htmlquery.OutputHTML(mergedBoth, true)
	if !strings.Contains(outBoth, `value="bank_accounts"`) {
		t.Fatalf("bank tab lost after commercial merge")
	}
	if !strings.Contains(outBoth, `value="commercial_identifiers"`) {
		t.Fatalf("expected commercial_identifiers tab after commercial merge, got:\n%s", outBoth)
	}
}
