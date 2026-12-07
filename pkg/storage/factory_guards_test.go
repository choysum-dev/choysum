// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package storage_test

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/storage"
)

func TestRegisterPanicsOnBlankProvider(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Fatal("Register() should panic on blank provider")
		}
	}()
	storage.Register("  \t", func(att *config.AttachmentConfig) (storage.StoredContentDriver, error) {
		_ = att
		return stubDriver{provider: "blank"}, nil
	})
}

func TestRegisterPanicsOnNilFactory(t *testing.T) {
	defer func() {
		got := recover()
		if got == nil {
			t.Fatal("Register() should panic on nil factory")
		}
		msg, _ := got.(string)
		if !strings.Contains(msg, "factory is required") {
			t.Fatalf("panic = %#v, want factory is required", got)
		}
	}()
	storage.Register("phase1-nil-factory", nil)
}

func TestExistsAndNewDriverRejectBlankOrUnknownProvider(t *testing.T) {
	if storage.Exists("   ") {
		t.Fatal("Exists(blank) = true, want false")
	}
	if storage.Exists("") {
		t.Fatal("Exists(\"\") = true, want false")
	}

	factory := storage.NewFactory()
	_, err := factory.NewDriver(" \t", nil)
	if err == nil || !strings.Contains(err.Error(), "provider name is required") {
		t.Fatalf("NewDriver(blank) = %v", err)
	}
	_, err = factory.NewDriver("no-such-storage-provider-xyz", nil)
	if err == nil || !strings.Contains(err.Error(), "not registered") {
		t.Fatalf("NewDriver(unknown) = %v", err)
	}
}
