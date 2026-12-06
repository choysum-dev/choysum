// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package converter

import (
	"encoding/json"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/dynamicpb"
	"google.golang.org/protobuf/types/known/anypb"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"
	"math"
	"math/bits"
	"reflect"
	"strings"
	"testing"
	"time"
)

func testDescriptors(t *testing.T) (protoreflect.MessageDescriptor, protoreflect.MessageDescriptor, protoreflect.MessageDescriptor, protoreflect.MessageDescriptor, protoreflect.MessageDescriptor, protoreflect.EnumDescriptor) {
	t.Helper()
	file := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("converter_test.proto"),
		Package: proto.String("convertertest"),
		EnumType: []*descriptorpb.EnumDescriptorProto{{
			Name: proto.String("Status"),
			Value: []*descriptorpb.EnumValueDescriptorProto{
				{Name: proto.String("STATUS_UNKNOWN"), Number: proto.Int32(0)},
				{Name: proto.String("STATUS_READY"), Number: proto.Int32(1)},
			},
		}},
		MessageType: []*descriptorpb.DescriptorProto{
			{
				Name: proto.String("Nested"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("label"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
			{
				Name: proto.String("Container"),
				NestedType: []*descriptorpb.DescriptorProto{{
					Name: proto.String("AttributesEntry"),
					Options: &descriptorpb.MessageOptions{
						MapEntry: proto.Bool(true),
					},
					Field: []*descriptorpb.FieldDescriptorProto{
						{Name: proto.String("key"), Number: proto.Int32(1), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
						{Name: proto.String("value"), Number: proto.Int32(2), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(), TypeName: proto.String(".convertertest.Nested")},
					},
				}, {
					Name: proto.String("LabelsEntry"),
					Options: &descriptorpb.MessageOptions{
						MapEntry: proto.Bool(true),
					},
					Field: []*descriptorpb.FieldDescriptorProto{
						{Name: proto.String("key"), Number: proto.Int32(1), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
						{Name: proto.String("value"), Number: proto.Int32(2), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
					},
				}, {
					Name: proto.String("IntLabelsEntry"),
					Options: &descriptorpb.MessageOptions{
						MapEntry: proto.Bool(true),
					},
					Field: []*descriptorpb.FieldDescriptorProto{
						{Name: proto.String("key"), Number: proto.Int32(1), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_INT32.Enum()},
						{Name: proto.String("value"), Number: proto.Int32(2), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
					},
				}},
				Field: []*descriptorpb.FieldDescriptorProto{
					{Name: proto.String("name"), Number: proto.Int32(1), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
					{Name: proto.String("count"), Number: proto.Int32(2), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_INT32.Enum()},
					{Name: proto.String("tags"), Number: proto.Int32(3), Label: descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
					{Name: proto.String("nested"), Number: proto.Int32(4), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(), TypeName: proto.String(".convertertest.Nested")},
					{Name: proto.String("enabled"), Number: proto.Int32(5), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_BOOL.Enum()},
					{Name: proto.String("ratio"), Number: proto.Int32(6), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_FLOAT.Enum()},
					{Name: proto.String("score"), Number: proto.Int32(7), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_DOUBLE.Enum()},
					{Name: proto.String("raw"), Number: proto.Int32(8), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_BYTES.Enum()},
					{Name: proto.String("total"), Number: proto.Int32(9), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_UINT64.Enum()},
					{Name: proto.String("status"), Number: proto.Int32(10), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_ENUM.Enum(), TypeName: proto.String(".convertertest.Status")},
					{Name: proto.String("big_count"), Number: proto.Int32(11), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_INT64.Enum()},
					{Name: proto.String("small_count"), Number: proto.Int32(12), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_UINT32.Enum()},
					{Name: proto.String("items"), Number: proto.Int32(13), Label: descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(), TypeName: proto.String(".convertertest.Nested")},
					{Name: proto.String("attributes"), Number: proto.Int32(14), Label: descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(), TypeName: proto.String(".convertertest.Container.AttributesEntry")},
					{Name: proto.String("labels"), Number: proto.Int32(15), Label: descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(), TypeName: proto.String(".convertertest.Container.LabelsEntry")},
					{Name: proto.String("int_labels"), Number: proto.Int32(16), Label: descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(), TypeName: proto.String(".convertertest.Container.IntLabelsEntry")},
				},
			},
			{
				Name: proto.String("NoList"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("name"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
			{
				Name: proto.String("Empty"),
			},
			{
				Name: proto.String("NumberFirst"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("count"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_INT32.Enum(),
				}},
			},
			{
				Name: proto.String("RepeatedNestedOnly"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:     proto.String("items"),
					Number:   proto.Int32(1),
					Label:    descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
					Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
					TypeName: proto.String(".convertertest.Nested"),
				}},
			},
		},
	}

	fd, err := protodesc.NewFile(file, nil)
	if err != nil {
		t.Fatalf("protodesc.NewFile: %v", err)
	}
	return fd.Messages().ByName("Container"), fd.Messages().ByName("NoList"), fd.Messages().ByName("Empty"), fd.Messages().ByName("NumberFirst"), fd.Messages().ByName("RepeatedNestedOnly"), fd.Enums().ByName("Status")
}

func TestMessageToAnyAndMapCoverWellKnownAndGenericMessages(t *testing.T) {
	containerDesc, _, _, _, _, _ := testDescriptors(t)
	container := dynamicpb.NewMessage(containerDesc)
	if err := AnyToMessage(map[string]interface{}{
		"name":    "choysum",
		"count":   float64(3),
		"tags":    []interface{}{"a", "b"},
		"nested":  map[string]interface{}{"label": "child"},
		"enabled": true,
	}, container); err != nil {
		t.Fatalf("AnyToMessage(container): %v", err)
	}

	converted, err := MessageToAny(container)
	if err != nil {
		t.Fatalf("MessageToAny(container): %v", err)
	}
	resultMap, ok := converted.(map[string]interface{})
	if !ok {
		t.Fatalf("MessageToAny(container) type = %T", converted)
	}
	if resultMap["name"] != "choysum" || resultMap["count"].(float64) != 3 || resultMap["enabled"] != true {
		t.Fatalf("unexpected converted map: %#v", resultMap)
	}

	mapped, err := MessageToMap(container)
	if err != nil {
		t.Fatalf("MessageToMap(container): %v", err)
	}
	if mapped["name"] != "choysum" {
		t.Fatalf("unexpected mapped result: %#v", mapped)
	}

	structMsg, err := structpb.NewStruct(map[string]interface{}{"name": "choysum", "count": float64(2), "flag": true})
	if err != nil {
		t.Fatalf("structpb.NewStruct: %v", err)
	}
	converted, err = MessageToAny(structMsg.ProtoReflect())
	if err != nil {
		t.Fatalf("MessageToAny(struct): %v", err)
	}
	structMap := converted.(map[string]interface{})
	if structMap["name"] != "choysum" || structMap["flag"] != true {
		t.Fatalf("unexpected struct conversion: %#v", structMap)
	}

	valueMsg, err := structpb.NewValue("text")
	if err != nil {
		t.Fatalf("structpb.NewValue: %v", err)
	}
	converted, err = MessageToAny(valueMsg.ProtoReflect())
	if err != nil || converted != "text" {
		t.Fatalf("MessageToAny(value) = %#v, %v", converted, err)
	}
	if _, err := MessageToMap(valueMsg.ProtoReflect()); err == nil || !strings.Contains(err.Error(), "not a map") {
		t.Fatalf("expected MessageToMap(value) error, got %v", err)
	}
}

func TestAnyToMessageSliceAndWellKnownHelpers(t *testing.T) {
	containerDesc, noListDesc, emptyDesc, _, repeatedNestedDesc, _ := testDescriptors(t)
	container := dynamicpb.NewMessage(containerDesc)
	if err := SliceToMessage([]interface{}{"a", "2"}, container); err != nil {
		t.Fatalf("SliceToMessage(container): %v", err)
	}
	tagsField := containerDesc.Fields().ByName("tags")
	tags := container.Get(tagsField).List()
	if tags.Len() != 2 || tags.Get(0).String() != "a" || tags.Get(1).String() != "2" {
		t.Fatalf("unexpected tags list: %#v", tags)
	}
	if err := SliceToMessage([]interface{}{"a", 2}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "cannot convert") {
		t.Fatalf("expected SliceToMessage non-string item error, got %v", err)
	}

	noList := dynamicpb.NewMessage(noListDesc)
	if err := SliceToMessage([]interface{}{"x"}, noList); err == nil || !strings.Contains(err.Error(), "no suitable repeated field") {
		t.Fatalf("expected no repeated field error, got %v", err)
	}

	repeatedNested := dynamicpb.NewMessage(repeatedNestedDesc)
	if err := SliceToMessage([]interface{}{map[string]interface{}{"label": "first"}}, repeatedNested); err != nil {
		t.Fatalf("SliceToMessage(repeated message): %v", err)
	}
	itemsField := repeatedNestedDesc.Fields().ByName("items")
	items := repeatedNested.Get(itemsField).List()
	if items.Len() != 1 || items.Get(0).Message().Get(items.Get(0).Message().Descriptor().Fields().ByName("label")).String() != "first" {
		t.Fatalf("unexpected repeated message items: %#v", items)
	}

	empty := dynamicpb.NewMessage(emptyDesc)
	if err := AnyToMessage("ignored", empty); err != nil {
		t.Fatalf("AnyToMessage(empty): %v", err)
	}
	if empty.Range(func(protoreflect.FieldDescriptor, protoreflect.Value) bool { return false }); false {
		t.Fatal("unreachable")
	}

	valueDyn := dynamicpb.NewMessage((&structpb.Value{}).ProtoReflect().Descriptor())
	if err := AnyToMessage(map[string]interface{}{"name": "choysum"}, valueDyn); err != nil {
		t.Fatalf("AnyToMessage(value): %v", err)
	}
	got, err := extractProtoValue(valueDyn)
	if err != nil {
		t.Fatalf("extractProtoValue: %v", err)
	}
	valueMap, ok := got.(map[string]interface{})
	if !ok || valueMap["name"] != "choysum" {
		t.Fatalf("unexpected extracted struct value: %#v", got)
	}

	listDyn := dynamicpb.NewMessage((&structpb.ListValue{}).ProtoReflect().Descriptor())
	if err := AnyToMessage([]interface{}{true, "x", float64(3)}, listDyn); err != nil {
		t.Fatalf("AnyToMessage(list): %v", err)
	}
	got, err = extractProtoList(listDyn)
	if err != nil {
		t.Fatalf("extractProtoList: %v", err)
	}
	list := got.([]interface{})
	if len(list) != 3 || list[0] != true || list[1] != "x" || list[2].(float64) != 3 {
		t.Fatalf("unexpected extracted list: %#v", list)
	}

	anyValue, err := anypb.New(structpb.NewStringValue("hello"))
	if err != nil {
		t.Fatalf("anypb.New: %v", err)
	}
	got, err = extractProtoAny(anyValue)
	if err != nil {
		t.Fatalf("extractProtoAny: %v", err)
	}
	anyMap, ok := got.(map[string]interface{})
	if !ok || !strings.Contains(anyMap["@type"].(string), "google.protobuf.Value") {
		t.Fatalf("unexpected extracted any: %#v", got)
	}

	structMsg, err := structpb.NewStruct(map[string]interface{}{"flag": true})
	if err != nil {
		t.Fatalf("structpb.NewStruct: %v", err)
	}
	if got, err = extractWellKnownType(structMsg.ProtoReflect()); err != nil {
		t.Fatalf("extractWellKnownType(struct): %v", err)
	} else if got.(map[string]interface{})["flag"] != true {
		t.Fatalf("unexpected extractWellKnownType(struct): %#v", got)
	}

	listMsg, err := structpb.NewList([]interface{}{float64(1), "two"})
	if err != nil {
		t.Fatalf("structpb.NewList: %v", err)
	}
	if got, err = extractWellKnownType(listMsg.ProtoReflect()); err != nil {
		t.Fatalf("extractWellKnownType(list): %v", err)
	} else if len(got.([]interface{})) != 2 {
		t.Fatalf("unexpected extractWellKnownType(list): %#v", got)
	}

	custom := dynamicpb.NewMessage(containerDesc)
	if err := AnyToMessage(map[string]interface{}{"name": "fallback"}, custom); err != nil {
		t.Fatalf("AnyToMessage(custom): %v", err)
	}
	if got, err = extractWellKnownType(custom); err != nil {
		t.Fatalf("extractWellKnownType(custom fallback): %v", err)
	} else if got.(map[string]interface{})["name"] != "fallback" {
		t.Fatalf("unexpected custom fallback conversion: %#v", got)
	}
}

func TestSetProtoHelpersAndConvertToProtoValue(t *testing.T) {
	containerDesc, _, _, _, _, statusEnum := testDescriptors(t)
	valueDyn := dynamicpb.NewMessage((&structpb.Value{}).ProtoReflect().Descriptor())
	if err := setProtoValue(nil, valueDyn); err != nil {
		t.Fatalf("setProtoValue(nil): %v", err)
	}
	got, err := extractProtoValue(valueDyn)
	if err != nil || got != nil {
		t.Fatalf("extractProtoValue(nil) = %#v, %v", got, err)
	}
	if err := setProtoValue(struct{}{}, valueDyn); err == nil || !strings.Contains(err.Error(), "unsupported value type") {
		t.Fatalf("expected unsupported setProtoValue error, got %v", err)
	}
	if err := setProtoValue(true, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "expected google.protobuf.Value") {
		t.Fatalf("expected wrong message type error, got %v", err)
	}
	for _, check := range []struct {
		name string
		in   interface{}
		want interface{}
	}{
		{name: "bool", in: true, want: true},
		{name: "float32", in: float32(1.5), want: float64(1.5)},
		{name: "int", in: int32(3), want: float64(3)},
		{name: "string", in: "hello", want: "hello"},
		{name: "struct", in: map[string]interface{}{"x": "y"}, want: map[string]interface{}{"x": "y"}},
		{name: "list", in: []interface{}{true, float64(2)}, want: []interface{}{true, float64(2)}},
	} {
		msg := dynamicpb.NewMessage((&structpb.Value{}).ProtoReflect().Descriptor())
		if err := setProtoValue(check.in, msg); err != nil {
			t.Fatalf("setProtoValue(%s): %v", check.name, err)
		}
		got, err := extractProtoValue(msg)
		if err != nil {
			t.Fatalf("extractProtoValue(%s): %v", check.name, err)
		}
		if !reflect.DeepEqual(got, check.want) {
			t.Fatalf("%s extracted value = %#v, want %#v", check.name, got, check.want)
		}
	}

	structDyn := dynamicpb.NewMessage((&structpb.Struct{}).ProtoReflect().Descriptor())
	if err := setProtoStruct(map[string]interface{}{"name": "choysum", "enabled": true}, structDyn); err != nil {
		t.Fatalf("setProtoStruct: %v", err)
	}
	got, err = extractProtoStruct(structDyn)
	if err != nil {
		t.Fatalf("extractProtoStruct: %v", err)
	}
	if !reflect.DeepEqual(got, map[string]interface{}{"enabled": true, "name": "choysum"}) {
		t.Fatalf("unexpected extracted struct: %#v", got)
	}
	if err := setProtoStruct([]interface{}{"bad"}, structDyn); err == nil || !strings.Contains(err.Error(), "expected map[string]interface{}") {
		t.Fatalf("expected setProtoStruct type error, got %v", err)
	}
	if err := setProtoList("bad", dynamicpb.NewMessage((&structpb.ListValue{}).ProtoReflect().Descriptor())); err == nil || !strings.Contains(err.Error(), "expected []interface{}") {
		t.Fatalf("expected setProtoList type error, got %v", err)
	}

	fields := containerDesc.Fields()
	checks := []struct {
		name string
		in   interface{}
		want interface{}
	}{
		{name: "enabled", in: true, want: true},
		{name: "count", in: int64(7), want: int32(7)},
		{name: "big_count", in: int32(8), want: int64(8)},
		{name: "small_count", in: uint(5), want: uint64(5)},
		{name: "ratio", in: int32(2), want: float32(2)},
		{name: "score", in: int64(9), want: float64(9)},
		{name: "raw", in: []byte("ab"), want: []byte("ab")},
		{name: "total", in: float64(11), want: uint64(11)},
		{name: "name", in: "choysum", want: "choysum"},
		{name: "status", in: int32(1), want: protoreflect.EnumNumber(1)},
		{name: "status", in: "STATUS_READY", want: statusEnum.Values().ByName("STATUS_READY").Number()},
	}
	for _, check := range checks {
		field := fields.ByName(protoreflect.Name(check.name))
		value, err := ConvertToProtoValue(check.in, field)
		if err != nil {
			t.Fatalf("ConvertToProtoValue(%s): %v", check.name, err)
		}
		switch want := check.want.(type) {
		case bool:
			if value.Bool() != want {
				t.Fatalf("%s bool = %v, want %v", check.name, value.Bool(), want)
			}
		case int32:
			if value.Int() != int64(want) {
				t.Fatalf("%s int = %d, want %d", check.name, value.Int(), want)
			}
		case float32:
			if value.Float() != float64(want) {
				t.Fatalf("%s float = %v, want %v", check.name, value.Float(), want)
			}
		case float64:
			if value.Float() != want {
				t.Fatalf("%s double = %v, want %v", check.name, value.Float(), want)
			}
		case []byte:
			if !reflect.DeepEqual(value.Bytes(), want) {
				t.Fatalf("%s bytes = %v, want %v", check.name, value.Bytes(), want)
			}
		case uint64:
			if value.Uint() != want {
				t.Fatalf("%s uint = %d, want %d", check.name, value.Uint(), want)
			}
		case string:
			if value.String() != want {
				t.Fatalf("%s string = %q, want %q", check.name, value.String(), want)
			}
		case protoreflect.EnumNumber:
			if value.Enum() != want {
				t.Fatalf("%s enum = %d, want %d", check.name, value.Enum(), want)
			}
		}
	}

	if _, err := ConvertToProtoValue(nil, fields.ByName("name")); err == nil || !strings.Contains(err.Error(), "nil value") {
		t.Fatalf("expected nil conversion error, got %v", err)
	}
	if _, err := ConvertToProtoValue("bad", fields.ByName("enabled")); err == nil || !strings.Contains(err.Error(), "cannot convert string to bool") {
		t.Fatalf("expected bool conversion error, got %v", err)
	}
	if _, err := ConvertToProtoValue(123, fields.ByName("name")); err == nil || !strings.Contains(err.Error(), "cannot convert") {
		t.Fatalf("expected string conversion error for non-string, got %v", err)
	}
	if _, err := ConvertToProtoValue("bad", fields.ByName("count")); err == nil || !strings.Contains(err.Error(), "cannot convert string to int32") {
		t.Fatalf("expected int32 conversion error, got %v", err)
	}
	if _, err := ConvertToProtoValue(int64(math.MaxInt32)+1, fields.ByName("count")); err == nil || !strings.Contains(err.Error(), "out of int32 range") {
		t.Fatalf("expected int32 range error, got %v", err)
	}
	if _, err := ConvertToProtoValue(float64(math.MaxInt32)+1, fields.ByName("count")); err == nil || !strings.Contains(err.Error(), "out of int32 range") {
		t.Fatalf("expected float64->int32 range error, got %v", err)
	}
	if _, err := ConvertToProtoValue("bad", fields.ByName("big_count")); err == nil || !strings.Contains(err.Error(), "cannot convert string to int64") {
		t.Fatalf("expected int64 conversion error, got %v", err)
	}
	if _, err := ConvertToProtoValue("bad", fields.ByName("small_count")); err == nil || !strings.Contains(err.Error(), "cannot convert string to uint32") {
		t.Fatalf("expected uint32 conversion error, got %v", err)
	}
	if _, err := ConvertToProtoValue(-1, fields.ByName("small_count")); err == nil || !strings.Contains(err.Error(), "out of uint32 range") {
		t.Fatalf("expected uint32 range error, got %v", err)
	}
	if _, err := ConvertToProtoValue(float64(math.MaxUint32)+1, fields.ByName("small_count")); err == nil || !strings.Contains(err.Error(), "out of uint32 range") {
		t.Fatalf("expected float64->uint32 range error, got %v", err)
	}
	if _, err := ConvertToProtoValue(int64(math.MaxInt32)+1, fields.ByName("status")); err == nil || !strings.Contains(err.Error(), "out of enum range") {
		t.Fatalf("expected enum range error, got %v", err)
	}
	if _, err := ConvertToProtoValue("bad", fields.ByName("score")); err == nil || !strings.Contains(err.Error(), "cannot convert string to float64") {
		t.Fatalf("expected float64 conversion error, got %v", err)
	}
	if _, err := ConvertToProtoValue("bad", fields.ByName("raw")); err == nil || !strings.Contains(err.Error(), "cannot convert string to bytes") {
		t.Fatalf("expected bytes conversion error, got %v", err)
	}
	if _, err := ConvertToProtoValue("UNKNOWN_ENUM", fields.ByName("status")); err == nil || !strings.Contains(err.Error(), "cannot convert string to enum") {
		t.Fatalf("expected enum conversion error, got %v", err)
	}
	if !isWellKnownType((&structpb.Value{}).ProtoReflect().Descriptor()) {
		t.Fatal("expected Value descriptor to be treated as well-known type")
	}
	if isWellKnownType(containerDesc) {
		t.Fatal("did not expect custom descriptor to be treated as well-known type")
	}
}

func TestMapToMessageHandlesRepeatedMessagesMapsAndRejectsIllegalFields(t *testing.T) {
	containerDesc, _, _, _, _, _ := testDescriptors(t)
	container := dynamicpb.NewMessage(containerDesc)
	if err := MapToMessage(map[string]interface{}{
		"name":            "ok",
		"__choysum_plain": true, // transport marker must not fail typed message encode
		"items":           []interface{}{map[string]interface{}{"label": "first"}, map[string]interface{}{"label": "second"}},
		"attributes":      map[string]interface{}{"primary": map[string]interface{}{"label": "core"}},
	}, container); err != nil {
		t.Fatalf("MapToMessage(valid): %v", err)
	}
	if container.Get(container.Descriptor().Fields().ByName("name")).String() != "ok" {
		t.Fatalf("expected name=ok after ignoring __choysum_plain")
	}

	itemsField := containerDesc.Fields().ByName("items")
	items := container.Get(itemsField).List()
	if items.Len() != 2 {
		t.Fatalf("items len = %d, want 2", items.Len())
	}
	firstItem := items.Get(0).Message()
	if firstItem.Get(firstItem.Descriptor().Fields().ByName("label")).String() != "first" {
		t.Fatalf("unexpected first item: %v", firstItem.Interface())
	}

	attrsField := containerDesc.Fields().ByName("attributes")
	attrs := container.Get(attrsField).Map()
	if attrs.Len() != 1 {
		t.Fatalf("attributes len = %d, want 1", attrs.Len())
	}
	primary := attrs.Get(protoreflect.ValueOfString("primary").MapKey()).Message()
	if primary.Get(primary.Descriptor().Fields().ByName("label")).String() != "core" {
		t.Fatalf("unexpected map value: %v", primary.Interface())
	}

	if err := MapToMessage(map[string]interface{}{"missing": "x"}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("expected unknown field error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"missing": nil}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("expected unknown nil field error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"count": "bad"}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "count") {
		t.Fatalf("expected count conversion error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"items": "not-a-list"}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "expects a list") {
		t.Fatalf("expected list type error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"tags": []string{"x", "y"}}, dynamicpb.NewMessage(containerDesc)); err != nil {
		t.Fatalf("MapToMessage([]string tags): %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"name": 42}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "cannot convert") {
		t.Fatalf("expected string conversion error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"items": []interface{}{map[string]interface{}{"unknown": "x"}}}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("expected nested list item error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"tags": []interface{}{1}}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "cannot convert") {
		t.Fatalf("expected scalar list item error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"attributes": "not-a-map"}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "expects a map") {
		t.Fatalf("expected map type error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"int_labels": map[string]interface{}{"1": "a"}}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "unsupported map key kind") {
		t.Fatalf("expected unsupported map key kind error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"attributes": map[string]interface{}{"k": map[string]interface{}{"unknown": "x"}}}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("expected nested map message conversion error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"labels": map[string]string{"env": "prod"}}, dynamicpb.NewMessage(containerDesc)); err != nil {
		t.Fatalf("MapToMessage(map[string]string labels): %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"labels": map[string]interface{}{"env": 1}}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "cannot convert") {
		t.Fatalf("expected scalar map value conversion error, got %v", err)
	}
	if err := MapToMessage(map[string]interface{}{"nested": map[string]interface{}{"unknown": "x"}}, dynamicpb.NewMessage(containerDesc)); err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("expected nested message field error, got %v", err)
	}
	if err := SliceToMessage([]interface{}{map[string]interface{}{"unknown": "x"}}, dynamicpb.NewMessage(containerDesc)); err == nil {
		t.Fatal("expected SliceToMessage nested item conversion error")
	}
	_, _, _, _, repeatedNestedDesc, _ := testDescriptors(t)
	if err := SliceToMessage([]interface{}{map[string]interface{}{"unknown": "x"}}, dynamicpb.NewMessage(repeatedNestedDesc)); err == nil || !strings.Contains(err.Error(), "index 0") {
		t.Fatalf("expected SliceToMessage nested message index error, got %v", err)
	}
	if err := SliceToMessage([]interface{}{1, "bad"}, dynamicpb.NewMessage(containerDesc)); err == nil {
		t.Fatal("expected SliceToMessage item conversion error")
	}
}

func TestAnyToMessageSimpleValueAndMessageToAnyForAny(t *testing.T) {
	containerDesc, _, _, numberFirstDesc, _, _ := testDescriptors(t)
	container := dynamicpb.NewMessage(containerDesc)
	if err := AnyToMessage("choysum", container); err != nil {
		t.Fatalf("AnyToMessage(simple): %v", err)
	}
	nameField := containerDesc.Fields().ByName("name")
	if container.Get(nameField).String() != "choysum" {
		t.Fatalf("unexpected first-field assignment: %v", container.Get(nameField))
	}

	anyValue, err := anypb.New(structpb.NewStructValue(&structpb.Struct{Fields: map[string]*structpb.Value{"x": structpb.NewStringValue("y")}}))
	if err != nil {
		t.Fatalf("anypb.New struct: %v", err)
	}
	converted, err := MessageToAny(anyValue.ProtoReflect())
	if err != nil {
		t.Fatalf("MessageToAny(any): %v", err)
	}
	anyMap, ok := converted.(map[string]interface{})
	if !ok || anyMap["@type"] == nil {
		t.Fatalf("unexpected MessageToAny(any) result: %#v", converted)
	}

	numberFirst := dynamicpb.NewMessage(numberFirstDesc)
	if err := AnyToMessage("bad", numberFirst); err == nil || !strings.Contains(err.Error(), "cannot convert string to int32") {
		t.Fatalf("expected AnyToMessage numeric conversion error, got %v", err)
	}
}

func TestTimestampWellKnownRoundTrip(t *testing.T) {
	desc := (&timestamppb.Timestamp{}).ProtoReflect().Descriptor()
	msg := dynamicpb.NewMessage(desc)

	if err := AnyToMessage("2020-01-02T03:04:05.006Z", msg); err != nil {
		t.Fatalf("AnyToMessage(string): %v", err)
	}
	got, err := MessageToAny(msg)
	if err != nil {
		t.Fatalf("MessageToAny: %v", err)
	}
	if got != "2020-01-02T03:04:05.006Z" {
		t.Fatalf("round-trip got %#v", got)
	}

	msgRFC := dynamicpb.NewMessage(desc)
	if err := AnyToMessage("2020-01-02T03:04:05Z", msgRFC); err != nil {
		t.Fatalf("AnyToMessage(RFC3339): %v", err)
	}
	gotRFC, err := MessageToAny(msgRFC)
	if err != nil || gotRFC != "2020-01-02T03:04:05Z" {
		t.Fatalf("RFC3339 round-trip %#v %v", gotRFC, err)
	}

	msg2 := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(map[string]interface{}{"seconds": float64(1), "nanos": float64(2)}, msg2); err != nil {
		t.Fatalf("AnyToMessage(map): %v", err)
	}
	msg2b := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(map[string]interface{}{"seconds": int64(3), "nanos": int32(4)}, msg2b); err != nil {
		t.Fatalf("AnyToMessage(map typed): %v", err)
	}
	msg2c := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(map[string]interface{}{"seconds": int(5), "nanos": int(6)}, msg2c); err != nil {
		t.Fatalf("AnyToMessage(map int): %v", err)
	}
	msg2d := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(map[string]interface{}{"seconds": json.Number("7"), "nanos": int64(8)}, msg2d); err != nil {
		t.Fatalf("AnyToMessage(map json.Number): %v", err)
	}
	msg2e := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(map[string]interface{}{"seconds": json.Number("9"), "nanos": json.Number("10")}, msg2e); err != nil {
		t.Fatalf("AnyToMessage(map json.Number nanos): %v", err)
	}
	if err := AnyToMessage(map[string]interface{}{"nanos": json.Number("x")}, dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected bad json.Number nanos")
	}
	if err := AnyToMessage(map[string]interface{}{"seconds": true}, dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected bad seconds type")
	}
	if err := AnyToMessage(map[string]interface{}{"nanos": true}, dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected bad nanos type")
	}
	if err := AnyToMessage(map[string]interface{}{"seconds": json.Number("x")}, dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected bad json.Number seconds")
	}

	msg3 := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(time.Unix(10, 0).UTC(), msg3); err != nil {
		t.Fatalf("AnyToMessage(time): %v", err)
	}
	msg3p := dynamicpb.NewMessage(desc)
	ptr := time.Unix(14, 15).UTC()
	if err := AnyToMessage(&ptr, msg3p); err != nil {
		t.Fatalf("AnyToMessage(*time.Time): %v", err)
	}
	if err := AnyToMessage((*time.Time)(nil), dynamicpb.NewMessage(desc)); err != nil {
		t.Fatalf("AnyToMessage(nil *time.Time): %v", err)
	}
	msg2f := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(map[string]interface{}{"seconds": int32(11), "nanos": int32(12)}, msg2f); err != nil {
		t.Fatalf("AnyToMessage(map int32 seconds): %v", err)
	}
	msg4 := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(float64(11.5), msg4); err != nil {
		t.Fatalf("AnyToMessage(float): %v", err)
	}
	msg4b := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(float64(-11.25), msg4b); err != nil {
		t.Fatalf("AnyToMessage(neg float): %v", err)
	}
	secField := desc.Fields().ByName("seconds")
	nanosField := desc.Fields().ByName("nanos")
	if msg4b.Get(secField).Int() != -12 || msg4b.Get(nanosField).Int() != 750_000_000 {
		t.Fatalf("neg float parts seconds=%d nanos=%d, want -12 / 750000000", msg4b.Get(secField).Int(), msg4b.Get(nanosField).Int())
	}
	msg5 := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(12, msg5); err != nil {
		t.Fatalf("AnyToMessage(int): %v", err)
	}
	msg6 := dynamicpb.NewMessage(desc)
	if err := AnyToMessage(int64(13), msg6); err != nil {
		t.Fatalf("AnyToMessage(int64): %v", err)
	}
	if err := AnyToMessage(nil, dynamicpb.NewMessage(desc)); err != nil {
		t.Fatalf("AnyToMessage(nil): %v", err)
	}
	if err := AnyToMessage("not-a-time", dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected invalid timestamp string error")
	}
	if err := AnyToMessage([]byte("x"), dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected unsupported type error")
	}
	if err := AnyToMessage(map[string]interface{}{"seconds": float64(1.5)}, dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected fractional seconds rejection")
	}
	if err := AnyToMessage(map[string]interface{}{"seconds": float64(1), "nanos": float64(-1)}, dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected negative nanos rejection")
	}
	if err := AnyToMessage(map[string]interface{}{"seconds": float64(1), "nanos": int64(1_000_000_000)}, dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected oversized nanos rejection")
	}
	if err := AnyToMessage(map[string]interface{}{"seconds": int64(-62_135_596_801)}, dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected CheckValid underflow rejection")
	}
	if err := AnyToMessage(math.NaN(), dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected NaN rejection")
	}
	if err := AnyToMessage(math.Inf(1), dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected +Inf rejection")
	}
	if err := AnyToMessage(float64(-62_135_596_801), dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected float underflow rejection")
	}
	if err := AnyToMessage(float64(253_402_300_800), dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected float overflow rejection")
	}
	if err := AnyToMessage(map[string]interface{}{"seconds": float64(1), "nanos": float64(1.5)}, dynamicpb.NewMessage(desc)); err == nil {
		t.Fatal("expected fractional nanos rejection")
	}

	carryMsg := dynamicpb.NewMessage(desc)
	carryIn := 10.0 + (1e9-0.4)/1e9 // rounds nanos to 1e9 → carry into seconds
	if err := AnyToMessage(carryIn, carryMsg); err != nil {
		t.Fatalf("AnyToMessage(carry): %v", err)
	}
	if carryMsg.Get(secField).Int() != 11 || carryMsg.Get(nanosField).Int() != 0 {
		t.Fatalf("carry parts seconds=%d nanos=%d, want 11 / 0", carryMsg.Get(secField).Int(), carryMsg.Get(nanosField).Int())
	}

	invalidOut := dynamicpb.NewMessage(desc)
	invalidOut.Set(secField, protoreflect.ValueOfInt64(1))
	invalidOut.Set(nanosField, protoreflect.ValueOfInt32(-1))
	if _, err := MessageToAny(invalidOut); err == nil {
		t.Fatal("expected extract CheckValid rejection for negative nanos")
	}
	invalidOut2 := dynamicpb.NewMessage(desc)
	invalidOut2.Set(secField, protoreflect.ValueOfInt64(-62_135_596_801))
	invalidOut2.Set(nanosField, protoreflect.ValueOfInt32(0))
	if _, err := MessageToAny(invalidOut2); err == nil {
		t.Fatal("expected extract CheckValid rejection for underflow seconds")
	}

	if err := setProtoTimestamp(nil, nil); err == nil {
		t.Fatal("expected nil msg error")
	}
	if _, err := extractProtoTimestamp(nil); err == nil {
		t.Fatal("expected nil extract error")
	}
}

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

func TestConvertToUint32_OutOfRangeAndTypes(t *testing.T) {
	t.Parallel()
	gotInt, err := convertToUint32(5)
	if err != nil || gotInt != 5 {
		t.Fatalf("pos int = %d err=%v", gotInt, err)
	}
	if got, err := convertToUint32(-1); err == nil || got != 0 || !strings.Contains(err.Error(), "out of uint32 range") {
		t.Fatalf("neg int = %d err=%v", got, err)
	}
	got, err := convertToUint32(uint(11))
	if err != nil || got != 11 {
		t.Fatalf("in-range uint = %d err=%v", got, err)
	}
	// uint(MaxUint32)+1 is not a valid constant on 32-bit targets (uint width is 32).
	// Build the value at runtime and run the overflow case only where uint can hold it.
	if bits.UintSize > 32 {
		wide := uint64(math.MaxUint32) + 1
		if got, err := convertToUint32(uint(wide)); err == nil || got != 0 || !strings.Contains(err.Error(), "out of uint32 range") {
			t.Fatalf("big uint = %d err=%v", got, err)
		}
	}
	got, err = convertToUint32(uint32(7))
	if err != nil || got != 7 {
		t.Fatalf("uint32 passthrough = %d err=%v", got, err)
	}
	got, err = convertToUint32(float64(9.8))
	if err != nil || got != 9 {
		t.Fatalf("float64 trunc = %d err=%v", got, err)
	}
	if _, err := convertToUint32(float64(math.MaxUint32) + 10); err == nil || !strings.Contains(err.Error(), "out of uint32 range") {
		t.Fatalf("big float: %v", err)
	}
	if _, err := convertToUint32("nope"); err == nil || !strings.Contains(err.Error(), "cannot convert") {
		t.Fatalf("string: %v", err)
	}
}

func TestConvertToEnumNumber_OutOfRangeAndTypes(t *testing.T) {
	t.Parallel()
	got, err := convertToEnumNumber(2)
	if err != nil || got != 2 {
		t.Fatalf("int = %v err=%v", got, err)
	}
	// int(MaxInt32)+1 and int(MinInt32)-1 are not valid constants on 32-bit targets.
	// Convert a non-constant int64 so the test package still compiles there.
	if bits.UintSize > 32 {
		above := int64(math.MaxInt32) + 1
		if n, err := convertToEnumNumber(int(above)); err == nil || n != 0 || !strings.Contains(err.Error(), "out of enum range") {
			t.Fatalf("big int = %v err=%v", n, err)
		}
		below := int64(math.MinInt32) - 1
		if n, err := convertToEnumNumber(int(below)); err == nil || n != 0 || !strings.Contains(err.Error(), "out of enum range") {
			t.Fatalf("small int = %v err=%v", n, err)
		}
	}
	got, err = convertToEnumNumber(int32(3))
	if err != nil || got != 3 {
		t.Fatalf("int32 = %v err=%v", got, err)
	}
	got, err = convertToEnumNumber(int64(4))
	if err != nil || got != 4 {
		t.Fatalf("int64 = %v err=%v", got, err)
	}
	if n, err := convertToEnumNumber(int64(math.MaxInt32) + 1); err == nil || n != 0 || !strings.Contains(err.Error(), "out of enum range") {
		t.Fatalf("big int64 = %v err=%v", n, err)
	}
	if n, err := convertToEnumNumber(int64(math.MinInt32) - 1); err == nil || n != 0 || !strings.Contains(err.Error(), "out of enum range") {
		t.Fatalf("small int64 = %v err=%v", n, err)
	}
	if _, err := convertToEnumNumber("enum"); err == nil || !strings.Contains(err.Error(), "cannot convert") {
		t.Fatalf("string: %v", err)
	}
}
