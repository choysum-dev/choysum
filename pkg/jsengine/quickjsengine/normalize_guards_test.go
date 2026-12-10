// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"errors"
	"testing"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/pkg/oerrors"
)

func TestNormalizeErrorMetadataMarshalFallback(t *testing.T) {
	prev := marshalErrorMetadataValue
	marshalErrorMetadataValue = func(any) ([]byte, error) { return nil, errors.New("marshal failed") }
	t.Cleanup(func() { marshalErrorMetadataValue = prev })

	got := NormalizeError(&quickjs.Error{
		Message:    "plain",
		JSONString: `{"metadata":{"fn":[1,2]}}`,
	})
	info := oerrors.GetErrorInfo(got)
	if info == nil || info.Metadata["fn"] != "[1 2]" {
		t.Fatalf("expected fmt.Sprint metadata fallback, got %#v", info)
	}
}
