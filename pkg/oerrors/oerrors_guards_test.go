// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package oerrors

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

func TestGetErrorAttrsNilAndIsPlain(t *testing.T) {
	if GetErrorAttrs(nil) != nil {
		t.Fatal("GetErrorAttrs(nil) want nil")
	}
	if Is(nil, "billing", "E1") {
		t.Fatal("Is(nil) want false")
	}
	if Is(errors.New("plain"), "billing", "E1") {
		t.Fatal("Is(plain) want false")
	}
}

func TestFormatErrorIncludesNonStackMetadata(t *testing.T) {
	err := New("billing", "E1", "msg").WithMetadata("stack", "hidden").WithMetadata("tenant", "acme")
	p := &testErrorPrinter{}
	cause := err.FormatError(p)
	if cause != nil {
		t.Fatalf("cause = %v", cause)
	}
	joined := strings.Join(p.parts, "")
	if !strings.Contains(joined, "tenant=acme") || strings.Contains(joined, "stack=") {
		t.Fatalf("FormatError output = %q", joined)
	}
}

func TestErrorInfoProtoAccessors(t *testing.T) {
	var nilInfo *ErrorInfo
	if nilInfo.GetErrorId() != "" || nilInfo.GetDomain() != "" || nilInfo.GetCode() != "" ||
		nilInfo.GetMessage() != "" || nilInfo.GetGrpcCode() != 0 || nilInfo.GetMetadata() != nil {
		t.Fatal("nil ErrorInfo getters should return zero values")
	}
	_ = nilInfo.ProtoReflect() // nil receiver MessageOf path

	info := &ErrorInfo{
		ErrorId:  "id-1",
		Domain:   "d",
		Code:     "c",
		Message:  "m",
		GrpcCode: 3,
		Metadata: map[string]string{"k": "v"},
	}
	if info.GetErrorId() != "id-1" || info.GetDomain() != "d" || info.GetCode() != "c" ||
		info.GetMessage() != "m" || info.GetGrpcCode() != 3 || info.GetMetadata()["k"] != "v" {
		t.Fatalf("getters = %#v", info)
	}
	_ = info.String()
	info.ProtoMessage()
	reflectMsg := info.ProtoReflect()
	if reflectMsg == nil {
		t.Fatal("ProtoReflect nil")
	}
	_, _ = info.Descriptor()
	info.Reset()
	if info.GetDomain() != "" || info.GetMetadata() != nil {
		t.Fatalf("Reset left %#v", info)
	}
	// Trigger gzip descriptor path used by Descriptor().
	_, _ = (*ErrorInfo)(nil).Descriptor()
	_ = fmt.Sprintf("%v", File_error_proto)
	// Second init hits the already-registered early return.
	file_error_proto_init()
}
