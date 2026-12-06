// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package converter

import (
	"testing"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/known/structpb"
)

func scalarField(t *testing.T, kind descriptorpb.FieldDescriptorProto_Type) protoreflect.FieldDescriptor {
	t.Helper()
	file := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("scalar_kind.proto"),
		Package: proto.String("scalarkind"),
		MessageType: []*descriptorpb.DescriptorProto{{
			Name: proto.String("Box"),
			Field: []*descriptorpb.FieldDescriptorProto{{
				Name:   proto.String("v"),
				Number: proto.Int32(1),
				Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
				Type:   kind.Enum(),
			}},
		}},
	}
	fd, err := protodesc.NewFile(file, nil)
	if err != nil {
		t.Fatal(err)
	}
	return fd.Messages().Get(0).Fields().Get(0)
}

func TestConvertToProtoValueNumericIdentities(t *testing.T) {
	int64Field := scalarField(t, descriptorpb.FieldDescriptorProto_TYPE_INT64)
	got, err := ConvertToProtoValue(int64(9), int64Field)
	if err != nil {
		t.Fatalf("int64 err = %v", err)
	}
	if got.Int() != 9 {
		t.Fatalf("int64 = %v, want 9", got.Int())
	}

	uint64Field := scalarField(t, descriptorpb.FieldDescriptorProto_TYPE_UINT64)
	got, err = ConvertToProtoValue(4, uint64Field)
	if err != nil {
		t.Fatalf("uint64 err = %v", err)
	}
	if got.Uint() != 4 {
		t.Fatalf("uint64 from int = %v, want 4", got.Uint())
	}

	floatField := scalarField(t, descriptorpb.FieldDescriptorProto_TYPE_FLOAT)
	got, err = ConvertToProtoValue(3, floatField)
	if err != nil {
		t.Fatalf("float err = %v", err)
	}
	if got.Float() != 3 {
		t.Fatalf("float from int = %v, want 3", got.Float())
	}

	doubleField := scalarField(t, descriptorpb.FieldDescriptorProto_TYPE_DOUBLE)
	got, err = ConvertToProtoValue(float64(1.5), doubleField)
	if err != nil {
		t.Fatalf("double err = %v", err)
	}
	if got.Float() != 1.5 {
		t.Fatalf("double = %v, want 1.5", got.Float())
	}
	got, err = ConvertToProtoValue(2, doubleField)
	if err != nil {
		t.Fatalf("double from int err = %v", err)
	}
	if got.Float() != 2 {
		t.Fatalf("double from int = %v, want 2", got.Float())
	}

	if _, err := ConvertToProtoValue("9", int64Field); err == nil {
		t.Fatal("string converted to int64")
	}
}

func TestConvertToInt32Identity(t *testing.T) {
	got, err := convertToInt32(int32(-3))
	if err != nil || got != -3 {
		t.Fatalf("int32 = (%d, %v)", got, err)
	}
}

func TestExtractProtoValueUnsetIsNull(t *testing.T) {
	got, err := extractProtoValue(&structpb.Value{})
	if err != nil || got != nil {
		t.Fatalf("unset value = (%#v, %v)", got, err)
	}
}
