// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package converter

import (
	"math"
	"reflect"
	"strings"
	"testing"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestConvertToProtoValueResidualNumericBranches(t *testing.T) {
	containerDesc, _, _, _, _, _ := testDescriptors(t)
	fields := containerDesc.Fields()

	cases := []struct {
		field string
		in    interface{}
		check func(t *testing.T, v protoreflect.Value)
	}{
		{
			field: "big_count",
			in:    int(42),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Int() != 42 {
					t.Fatalf("int->int64 = %d", v.Int())
				}
			},
		},
		{
			field: "big_count",
			in:    float64(9),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Int() != 9 {
					t.Fatalf("float64->int64 = %d", v.Int())
				}
			},
		},
		{
			field: "big_count",
			in:    float64(-3.9),
			check: func(t *testing.T, v protoreflect.Value) {
				// Go float64→int64 truncates toward zero.
				if v.Int() != -3 {
					t.Fatalf("neg float64->int64 = %d, want -3", v.Int())
				}
			},
		},
		{
			field: "total",
			in:    int(3),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Uint() != 3 {
					t.Fatalf("int->uint64 = %d", v.Uint())
				}
			},
		},
		{
			field: "total",
			in:    uint64(4),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Uint() != 4 {
					t.Fatalf("uint64 = %d", v.Uint())
				}
			},
		},
		{
			field: "ratio",
			in:    float64(1.25),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Float() != float64(float32(1.25)) {
					t.Fatalf("float64->float32 = %v", v.Float())
				}
			},
		},
		{
			field: "ratio",
			in:    float32(2.5),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Float() != float64(float32(2.5)) {
					t.Fatalf("float32 = %v", v.Float())
				}
			},
		},
		{
			field: "ratio",
			in:    int64(6),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Float() != 6 {
					t.Fatalf("int64->float32 = %v", v.Float())
				}
			},
		},
		{
			field: "score",
			in:    float32(3.5),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Float() != float64(float32(3.5)) {
					t.Fatalf("float32->float64 = %v", v.Float())
				}
			},
		},
		{
			field: "score",
			in:    int(8),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Float() != 8 {
					t.Fatalf("int->float64 = %v", v.Float())
				}
			},
		},
		{
			field: "count",
			in:    int(12),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Int() != 12 {
					t.Fatalf("int->int32 = %d", v.Int())
				}
			},
		},
		{
			field: "small_count",
			in:    uint(9),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Uint() != 9 {
					t.Fatalf("uint->uint32 = %d", v.Uint())
				}
			},
		},
		{
			field: "status",
			in:    int(1),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Enum() != 1 {
					t.Fatalf("int->enum = %d", v.Enum())
				}
			},
		},
		{
			field: "status",
			in:    int64(1),
			check: func(t *testing.T, v protoreflect.Value) {
				if v.Enum() != 1 {
					t.Fatalf("int64->enum = %d", v.Enum())
				}
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.field+"/"+reflect.TypeOf(tc.in).String(), func(t *testing.T) {
			got, err := ConvertToProtoValue(tc.in, fields.ByName(protoreflect.Name(tc.field)))
			if err != nil {
				t.Fatalf("ConvertToProtoValue: %v", err)
			}
			tc.check(t, got)
		})
	}
}

func TestConvertToProtoValueResidualErrorBranches(t *testing.T) {
	containerDesc, _, _, _, _, _ := testDescriptors(t)
	fields := containerDesc.Fields()

	if _, err := ConvertToProtoValue(-1, fields.ByName("total")); err == nil || !strings.Contains(err.Error(), "out of uint64 range") {
		t.Fatalf("negative int->uint64 = %v", err)
	}
	if _, err := ConvertToProtoValue(float64(-2), fields.ByName("total")); err == nil || !strings.Contains(err.Error(), "out of uint64 range") {
		t.Fatalf("negative float64->uint64 = %v", err)
	}
	if _, err := ConvertToProtoValue(true, fields.ByName("total")); err == nil || !strings.Contains(err.Error(), "cannot convert bool to uint64") {
		t.Fatalf("bool->uint64 = %v", err)
	}
	if _, err := ConvertToProtoValue(true, fields.ByName("ratio")); err == nil || !strings.Contains(err.Error(), "cannot convert bool to float32") {
		t.Fatalf("bool->float32 = %v", err)
	}
	if _, err := ConvertToProtoValue(int(math.MaxInt32)+1, fields.ByName("count")); err == nil || !strings.Contains(err.Error(), "out of int32 range") {
		t.Fatalf("int->int32 range = %v", err)
	}
	if _, err := ConvertToProtoValue(int(math.MinInt32)-1, fields.ByName("count")); err == nil || !strings.Contains(err.Error(), "out of int32 range") {
		t.Fatalf("int->int32 min range = %v", err)
	}
	// uint→uint32 overflow is covered via float64(MaxUint32)+1 in converter_test.go
	// (portable across 32/64-bit int widths).
	if _, err := ConvertToProtoValue(int(math.MaxInt32)+1, fields.ByName("status")); err == nil || !strings.Contains(err.Error(), "out of enum range") {
		t.Fatalf("int->enum range = %v", err)
	}
	if _, err := ConvertToProtoValue(true, fields.ByName("status")); err == nil || !strings.Contains(err.Error(), "cannot convert bool to enum") {
		t.Fatalf("bool->enum = %v", err)
	}
}

func TestSetProtoStructAndListWrongMessageType(t *testing.T) {
	containerDesc, _, _, _, _, _ := testDescriptors(t)
	wrong := dynamicpb.NewMessage(containerDesc)
	if err := setProtoStruct(map[string]interface{}{"a": 1}, wrong); err == nil || !strings.Contains(err.Error(), "expected google.protobuf.Struct") {
		t.Fatalf("setProtoStruct wrong type = %v", err)
	}
	if err := setProtoList([]interface{}{1}, wrong); err == nil || !strings.Contains(err.Error(), "expected google.protobuf.ListValue") {
		t.Fatalf("setProtoList wrong type = %v", err)
	}
}

func TestSetProtoValueNestedErrorsAndEmptyExtracts(t *testing.T) {
	valueDyn := dynamicpb.NewMessage((&structpb.Value{}).ProtoReflect().Descriptor())
	if err := setProtoValue(map[string]interface{}{"bad": struct{}{}}, valueDyn); err == nil || !strings.Contains(err.Error(), "unsupported value type") {
		t.Fatalf("nested struct error = %v", err)
	}
	if err := setProtoValue([]interface{}{struct{}{}}, valueDyn); err == nil || !strings.Contains(err.Error(), "unsupported value type") {
		t.Fatalf("nested list error = %v", err)
	}

	emptyStruct := dynamicpb.NewMessage((&structpb.Struct{}).ProtoReflect().Descriptor())
	got, err := extractProtoStruct(emptyStruct)
	if err != nil {
		t.Fatalf("extract empty struct: %v", err)
	}
	if m, ok := got.(map[string]interface{}); !ok || len(m) != 0 {
		t.Fatalf("empty struct = %#v", got)
	}

	emptyList := dynamicpb.NewMessage((&structpb.ListValue{}).ProtoReflect().Descriptor())
	got, err = extractProtoList(emptyList)
	if err != nil {
		t.Fatalf("extract empty list: %v", err)
	}
	if s, ok := got.([]interface{}); !ok || len(s) != 0 {
		t.Fatalf("empty list = %#v", got)
	}
}

func TestAnyToMessageSimpleValueRejectsBadConversion(t *testing.T) {
	_, _, _, numberFirst, _, _ := testDescriptors(t)
	msg := dynamicpb.NewMessage(numberFirst)
	if err := AnyToMessage("not-a-number", msg); err == nil || !strings.Contains(err.Error(), "cannot convert") {
		t.Fatalf("AnyToMessage simple value = %v", err)
	}
}
