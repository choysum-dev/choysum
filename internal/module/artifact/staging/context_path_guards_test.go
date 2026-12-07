// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestOpIDFromContext_Nil(t *testing.T) {
	t.Parallel()
	if _, ok := OpIDFromContext(nil); ok {
		t.Fatal("nil context must miss")
	}
	ctx := WithOpID(nil, "op_abc")
	got, ok := OpIDFromContext(ctx)
	if !ok || got != "op_abc" {
		t.Fatalf("WithOpID(nil) = %q ok=%v", got, ok)
	}
	// Production rejects Clean(opid) == filepath.Separator on every GOOS.
	if _, ok := OpIDFromContext(WithOpID(context.Background(), string(filepath.Separator))); ok {
		t.Fatal("root-like opid must be rejected")
	}
}

func TestTmpRootFromContext_Guards(t *testing.T) {
	t.Parallel()
	if _, ok := tmpRootFromContext(nil); ok {
		t.Fatal("nil context must miss")
	}
	if _, ok := tmpRootFromContext(context.Background()); ok {
		t.Fatal("background must miss")
	}
	root := t.TempDir()
	ctx := WithTmpRoot(nil, root)
	got, ok := tmpRootFromContext(ctx)
	if !ok || got == "" {
		t.Fatalf("WithTmpRoot = %q ok=%v", got, ok)
	}
	if _, ok := tmpRootFromContext(WithTmpRoot(context.Background(), "   ")); ok {
		t.Fatal("blank tmp root must be rejected")
	}
	fsRoot := filepath.VolumeName(filepath.Clean(os.TempDir())) + string(filepath.Separator)
	if _, ok := tmpRootFromContext(WithTmpRoot(context.Background(), fsRoot)); ok {
		t.Fatal("filesystem root tmp root must be rejected")
	}
	if _, ok := tmpRootFromContext(WithTmpRoot(context.Background(), string(filepath.Separator))); ok {
		t.Fatal("separator-only tmp root must be rejected")
	}
}

func TestNewOpID_NonEmpty(t *testing.T) {
	t.Parallel()
	a, b := NewOpID(), NewOpID()
	if a == "" || b == "" || a == b {
		t.Fatalf("NewOpID must yield unique non-empty ids: %q %q", a, b)
	}
}
