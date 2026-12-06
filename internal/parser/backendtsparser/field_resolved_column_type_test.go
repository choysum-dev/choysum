// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendtsparser

import "testing"

func TestResolveColumnType_MonetaryMapsToDecimal(t *testing.T) {
	if got := resolveColumnType("monetary"); got != "decimal" {
		t.Fatalf("resolveColumnType(monetary)=%q, want decimal", got)
	}
	// Logical FieldType remains distinct; only physical column type collapses.
	if got := resolveColumnType("decimal"); got != "decimal" {
		t.Fatalf("resolveColumnType(decimal)=%q, want decimal", got)
	}
}

func TestResolveColumnType_HtmlMapsToText(t *testing.T) {
	if got := resolveColumnType("html"); got != "text" {
		t.Fatalf("resolveColumnType(html)=%q, want text", got)
	}
	if got := resolveColumnType("text"); got != "text" {
		t.Fatalf("resolveColumnType(text)=%q, want text", got)
	}
}

func TestResolveColumnType_DynamicRecordMapsToChar(t *testing.T) {
	if got := resolveColumnType("DynamicRecord"); got != "char" {
		t.Fatalf("resolveColumnType(DynamicRecord)=%q, want char", got)
	}
	if got := resolveColumnType("ManyToOneRef"); got != "char" {
		t.Fatalf("resolveColumnType(ManyToOneRef)=%q, want char", got)
	}
}
