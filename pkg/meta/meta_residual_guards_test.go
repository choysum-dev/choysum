// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package meta

import (
	"errors"
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestRuntimeOptionsNilAndMissingPaths(t *testing.T) {
	if got := newRuntimeOptions(scope.PathsRuntimeOptions{}, false); got.modulesPath != "" {
		t.Fatalf("ok=false got %#v", got)
	}
	if got := runtimeOptionsFromScope(nil); got.modulesPath != "" {
		t.Fatalf("nil scope got %#v", got)
	}
}

func TestIsConventionalServiceNameInvalidUTF8(t *testing.T) {
	if isConventionalServiceName("\xff") {
		t.Fatal("invalid UTF-8 must be unconventional")
	}
}

func TestFieldSetResolvedSpecMarshalError(t *testing.T) {
	prev := fieldResolvedSpecMarshal
	t.Cleanup(func() { fieldResolvedSpecMarshal = prev })
	fieldResolvedSpecMarshal = func(any) ([]byte, error) {
		return nil, errors.New("marshal boom")
	}
	field := &Field{}
	if err := field.SetResolvedSpec(&FieldResolvedSpec{FieldName: "x"}); err == nil || err.Error() != "marshal boom" {
		t.Fatalf("err = %v", err)
	}
}
