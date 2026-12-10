// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package converter

import (
	"errors"
	"strings"
	"testing"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/dynamicpb"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// nilInterfaceMessage is a protoreflect.Message whose Interface() returns nil
// (mirrors views that only expose protoreflect without a backing ProtoMessage).
type nilInterfaceMessage struct {
	protoreflect.Message
}

func (nilInterfaceMessage) Interface() protoreflect.ProtoMessage {
	return nil
}

func TestMessageToMapAndAnyMarshalUnmarshalFailures(t *testing.T) {
	containerDesc, _, _, _, _, _ := testDescriptors(t)
	container := dynamicpb.NewMessage(containerDesc)
	container.Set(containerDesc.Fields().ByName("name"), protoreflect.ValueOfString("x"))

	origMarshal := protojsonMarshal
	t.Cleanup(func() { protojsonMarshal = origMarshal })
	protojsonMarshal = func(protojson.MarshalOptions, protoreflect.ProtoMessage) ([]byte, error) {
		return nil, errors.New("marshal boom")
	}
	if _, err := MessageToAny(container); err == nil || !strings.Contains(err.Error(), "marshal message to JSON failed") {
		t.Fatalf("MessageToAny marshal = %v", err)
	}
	if _, err := MessageToMap(container); err == nil || !strings.Contains(err.Error(), "marshal message to JSON failed") {
		t.Fatalf("MessageToMap marshal = %v", err)
	}

	protojsonMarshal = origMarshal
	origUnmarshal := jsonUnmarshal
	t.Cleanup(func() { jsonUnmarshal = origUnmarshal })
	jsonUnmarshal = func([]byte, any) error {
		return errors.New("unmarshal boom")
	}
	if _, err := MessageToAny(container); err == nil || !strings.Contains(err.Error(), "unmarshal JSON to interface failed") {
		t.Fatalf("MessageToAny unmarshal = %v", err)
	}
}

func TestMessageToAnyGenericMarshalUnmarshalFailures(t *testing.T) {
	origMarshal := protojsonMarshal
	origUnmarshal := jsonUnmarshal
	t.Cleanup(func() {
		protojsonMarshal = origMarshal
		jsonUnmarshal = origUnmarshal
	})

	msg := (&timestamppb.Timestamp{Seconds: 1}).ProtoReflect().Interface()
	protojsonMarshal = func(protojson.MarshalOptions, protoreflect.ProtoMessage) ([]byte, error) {
		return nil, errors.New("generic marshal")
	}
	if _, err := messageToAnyGeneric(msg); err == nil || err.Error() != "generic marshal" {
		t.Fatalf("messageToAnyGeneric marshal = %v", err)
	}

	protojsonMarshal = func(_ protojson.MarshalOptions, m protoreflect.ProtoMessage) ([]byte, error) {
		return []byte("not-json"), nil
	}
	if _, err := messageToAnyGeneric(msg); err == nil {
		t.Fatalf("messageToAnyGeneric unmarshal = %v", err)
	}
}

func TestExtractWellKnownTypeNilInterface(t *testing.T) {
	ts := timestamppb.Now()
	wrapped := nilInterfaceMessage{Message: ts.ProtoReflect()}
	got, err := extractWellKnownType(wrapped)
	if err != nil {
		t.Fatalf("extractWellKnownType: %v", err)
	}
	if _, ok := got.(string); !ok {
		t.Fatalf("expected RFC3339 string, got %T %#v", got, got)
	}
}

func TestExtractProtoStructAndListEmptyMapsAndExtractErrors(t *testing.T) {
	emptyFieldsStruct := dynamicpb.NewMessage((&structpb.Struct{}).ProtoReflect().Descriptor())
	fieldsFieldName := protoreflect.Name("fields")
	origHas := messageHasField
	t.Cleanup(func() { messageHasField = origHas })
	messageHasField = func(msg protoreflect.Message, fd protoreflect.FieldDescriptor) bool {
		if fd.Name() == fieldsFieldName {
			return true
		}
		return origHas(msg, fd)
	}
	got, err := extractProtoStruct(emptyFieldsStruct)
	if err != nil {
		t.Fatalf("extractProtoStruct empty map: %v", err)
	}
	if m, ok := got.(map[string]interface{}); !ok || len(m) != 0 {
		t.Fatalf("empty fields map = %#v", got)
	}

	emptyValuesList := dynamicpb.NewMessage((&structpb.ListValue{}).ProtoReflect().Descriptor())
	valuesFieldName := protoreflect.Name("values")
	messageHasField = func(msg protoreflect.Message, fd protoreflect.FieldDescriptor) bool {
		if fd.Name() == valuesFieldName {
			return true
		}
		return origHas(msg, fd)
	}
	got, err = extractProtoList(emptyValuesList)
	if err != nil {
		t.Fatalf("extractProtoList empty list: %v", err)
	}
	if s, ok := got.([]interface{}); !ok || len(s) != 0 {
		t.Fatalf("empty values list = %#v", got)
	}

	fullStruct, err := structpb.NewStruct(map[string]interface{}{"bad": "drop-me", "keep": "ok"})
	if err != nil {
		t.Fatal(err)
	}
	origHook := extractProtoValueHook
	t.Cleanup(func() { extractProtoValueHook = origHook })
	extractProtoValueHook = func(msg protoreflect.ProtoMessage) (interface{}, error) {
		ref := msg.ProtoReflect()
		if f := ref.Descriptor().Fields().ByName("string_value"); f != nil && ref.Has(f) && ref.Get(f).String() == "drop-me" {
			return nil, errors.New("skip entry")
		}
		return extractProtoValue(msg)
	}
	got, err = extractProtoStruct(fullStruct)
	if err != nil {
		t.Fatalf("extractProtoStruct hook: %v", err)
	}
	m := got.(map[string]interface{})
	if _, ok := m["bad"]; ok {
		t.Fatalf("expected bad key omitted, got %#v", m)
	}
	if m["keep"] != "ok" {
		t.Fatalf("keep = %#v", m["keep"])
	}

	fullList, err := structpb.NewList([]interface{}{nil, "x"})
	if err != nil {
		t.Fatal(err)
	}
	extractProtoValueHook = func(msg protoreflect.ProtoMessage) (interface{}, error) {
		ref := msg.ProtoReflect()
		if ref.Has(ref.Descriptor().Fields().ByName("null_value")) {
			return nil, errors.New("skip item")
		}
		return extractProtoValue(msg)
	}
	got, err = extractProtoList(fullList)
	if err != nil {
		t.Fatalf("extractProtoList hook: %v", err)
	}
	lst := got.([]interface{})
	if len(lst) != 1 || lst[0] != "x" {
		t.Fatalf("list after skip = %#v", lst)
	}
}

func TestAnyToMessageWellKnownStructAndListBranches(t *testing.T) {
	structDyn := dynamicpb.NewMessage((&structpb.Struct{}).ProtoReflect().Descriptor())
	if err := AnyToMessage(map[string]interface{}{"n": float64(1)}, structDyn); err != nil {
		t.Fatalf("AnyToMessage(Struct): %v", err)
	}
	listDyn := dynamicpb.NewMessage((&structpb.ListValue{}).ProtoReflect().Descriptor())
	if err := AnyToMessage([]interface{}{float64(2)}, listDyn); err != nil {
		t.Fatalf("AnyToMessage(ListValue): %v", err)
	}
}

func TestAnyToMessageSliceAndMapToMessageNilField(t *testing.T) {
	containerDesc, _, _, _, _, _ := testDescriptors(t)
	container := dynamicpb.NewMessage(containerDesc)
	if err := AnyToMessage([]interface{}{"a", "b"}, container); err != nil {
		t.Fatalf("AnyToMessage(slice): %v", err)
	}
	tags := container.Get(containerDesc.Fields().ByName("tags")).List()
	if tags.Len() != 2 {
		t.Fatalf("tags len = %d", tags.Len())
	}

	fresh := dynamicpb.NewMessage(containerDesc)
	if err := MapToMessage(map[string]interface{}{"count": nil, "name": "z"}, fresh); err != nil {
		t.Fatalf("MapToMessage nil count: %v", err)
	}
	if fresh.Has(fresh.Descriptor().Fields().ByName("count")) {
		t.Fatal("expected nil optional field omitted")
	}
}

func TestSetProtoStructAndListMissingDescriptorFields(t *testing.T) {
	brokenStructDesc := wktDescriptorWithoutField(t, "google.protobuf", "Struct", "fields")
	brokenStruct := dynamicpb.NewMessage(brokenStructDesc)
	if err := setProtoStruct(map[string]interface{}{"a": 1}, brokenStruct); err == nil || !strings.Contains(err.Error(), "fields field not found") {
		t.Fatalf("setProtoStruct missing fields = %v", err)
	}

	brokenListDesc := wktDescriptorWithoutField(t, "google.protobuf", "ListValue", "values")
	brokenList := dynamicpb.NewMessage(brokenListDesc)
	if err := setProtoList([]interface{}{1}, brokenList); err == nil || !strings.Contains(err.Error(), "values field not found") {
		t.Fatalf("setProtoList missing values = %v", err)
	}
}

func TestConvertToProtoValueUint64AndDoubleInt32(t *testing.T) {
	containerDesc, _, _, _, _, _ := testDescriptors(t)
	fields := containerDesc.Fields()

	got, err := ConvertToProtoValue(uint(7), fields.ByName("total"))
	if err != nil || got.Uint() != 7 {
		t.Fatalf("uint->uint64 = %v err=%v", got.Uint(), err)
	}
	got, err = ConvertToProtoValue(int32(5), fields.ByName("score"))
	if err != nil || got.Float() != 5 {
		t.Fatalf("int32->double = %v err=%v", got.Float(), err)
	}
}

func wktDescriptorWithoutField(t *testing.T, pkg, msgName, omitField string) protoreflect.MessageDescriptor {
	t.Helper()
	base := (&structpb.Struct{}).ProtoReflect().Descriptor()
	if msgName == "ListValue" {
		base = (&structpb.ListValue{}).ProtoReflect().Descriptor()
	}
	var fields []*descriptorpb.FieldDescriptorProto
	for i := 0; i < base.Fields().Len(); i++ {
		fd := base.Fields().Get(i)
		if string(fd.Name()) == omitField {
			continue
		}
		fields = append(fields, &descriptorpb.FieldDescriptorProto{
			Name:     proto.String(string(fd.Name())),
			Number:   proto.Int32(int32(fd.Number())),
			Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
			Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
			TypeName: proto.String(string(fd.Message().FullName())),
		})
	}
	file := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("broken_wkt.proto"),
		Package: proto.String(pkg),
		MessageType: []*descriptorpb.DescriptorProto{{
			Name:  proto.String(msgName),
			Field: fields,
		}},
	}
	fd, err := protodesc.NewFile(file, nil)
	if err != nil {
		t.Fatalf("protodesc.NewFile: %v", err)
	}
	return fd.Messages().ByName(protoreflect.Name(msgName))
}
