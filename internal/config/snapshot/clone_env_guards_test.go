// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package snapshot

import (
	"reflect"
	"testing"
)

func TestCloneAnyValueInvalidReflectClone(t *testing.T) {
	prev := cloneAnyReflectValueForAny
	cloneAnyReflectValueForAny = func(any) reflect.Value { return reflect.Value{} }
	t.Cleanup(func() { cloneAnyReflectValueForAny = prev })

	if got := cloneAnyValue("keep"); got != nil {
		t.Fatalf("invalid cloned value = %#v, want nil", got)
	}
}

func TestCloneAnyReflectValueNilMapAndSlice(t *testing.T) {
	t.Parallel()
	var nilMap map[string]int
	if got := cloneAnyReflectValue(reflect.ValueOf(nilMap)); got.Kind() != reflect.Map || !got.IsNil() {
		t.Fatalf("nil map = %#v", got)
	}
	var nilSlice []string
	if got := cloneAnyReflectValue(reflect.ValueOf(nilSlice)); got.Kind() != reflect.Slice || !got.IsNil() {
		t.Fatalf("nil slice = %#v", got)
	}
}