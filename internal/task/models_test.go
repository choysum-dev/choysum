// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"reflect"
	"strings"
	"testing"
)

func TestExecutionBaseModelColumns(t *testing.T) {
	typeOf := reflect.TypeOf(Execution{})
	for _, name := range []string{"Id", "DeletedAt", "CreatedUid", "UpdatedUid", "DeletedUid"} {
		field, ok := typeOf.FieldByName(name)
		if !ok {
			t.Fatalf("missing %s field", name)
		}
		if tag := field.Tag.Get("gorm"); tag == "" {
			t.Fatalf("%s missing gorm tag", name)
		}
	}
	idField, _ := typeOf.FieldByName("Id")
	if tag := idField.Tag.Get("gorm"); !containsTag(tag, "column:id") || !containsTag(tag, "primaryKey") {
		t.Fatalf("Id gorm tag mismatch: %q", tag)
	}
	jobField, ok := typeOf.FieldByName("JobId")
	if !ok {
		t.Fatal("missing JobId field")
	}
	if tag := jobField.Tag.Get("gorm"); !containsTag(tag, "uniqueIndex") || containsTag(tag, "primaryKey") {
		t.Fatalf("JobId gorm tag mismatch: %q", tag)
	}

	var nilExec *Execution
	if err := nilExec.BeforeCreate(nil); err != nil {
		t.Fatalf("nil BeforeCreate: %v", err)
	}

	rec := Execution{JobId: "job-before-create"}
	if err := rec.BeforeCreate(nil); err != nil {
		t.Fatalf("BeforeCreate: %v", err)
	}
	if len(strings.TrimSpace(rec.Id)) != 20 {
		t.Fatalf("BeforeCreate Id = %q", rec.Id)
	}
}

func TestExecutionErrorFields(t *testing.T) {
	typeOf := reflect.TypeOf(Execution{})

	field, ok := typeOf.FieldByName("ErrorHash")
	if !ok {
		t.Fatalf("missing ErrorHash field")
	}
	if tag := field.Tag.Get("gorm"); tag == "" || !containsTag(tag, "column:error_hash") {
		t.Fatalf("ErrorHash gorm tag mismatch: %q", tag)
	}

	field, ok = typeOf.FieldByName("ErrorTruncated")
	if !ok {
		t.Fatalf("missing ErrorTruncated field")
	}
	if tag := field.Tag.Get("gorm"); tag == "" || !containsTag(tag, "column:error_truncated") {
		t.Fatalf("ErrorTruncated gorm tag mismatch: %q", tag)
	}
}

func containsTag(tag string, fragment string) bool {
	return strings.Contains(tag, fragment)
}
