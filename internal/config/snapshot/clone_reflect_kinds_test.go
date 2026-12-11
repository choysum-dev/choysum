// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package snapshot

import (
	"reflect"
	"testing"
)

func TestCloneAnyReflectKinds(t *testing.T) {
	t.Parallel()

	original := map[string]any{
		"text":  "hello",
		"count": 3,
		"slice": []any{"a", map[string]int{"k": 1}},
		"nilMap": (map[string]int)(nil),
	}
	clonedMap := cloneAnyMap(original)
	if len(clonedMap) != len(original) {
		t.Fatalf("cloneAnyMap len = %d, want %d", len(clonedMap), len(original))
	}
	inner := clonedMap["slice"].([]any)[1].(map[string]int)
	inner["k"] = 9
	if original["slice"].([]any)[1].(map[string]int)["k"] != 1 {
		t.Fatal("nested map should be deep-copied")
	}

	var iface any = []string{"x", "y"}
	gotIface := cloneAnyValue(iface)
	slice := gotIface.([]string)
	slice[0] = "z"
	if iface.([]string)[0] != "x" {
		t.Fatal("slice clone should be independent")
	}

	var ifaceWithStruct any = struct{ N int }{N: 2}
	if got := cloneAnyValue(ifaceWithStruct); got.(struct{ N int }).N != 2 {
		t.Fatalf("interface clone = %#v", got)
	}

	if got := cloneAnyReflectValue(reflect.ValueOf(42)); !got.IsValid() || got.Int() != 42 {
		t.Fatalf("default branch int = %#v", got)
	}
}