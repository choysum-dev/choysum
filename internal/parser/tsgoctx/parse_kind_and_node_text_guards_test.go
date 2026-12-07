// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package tsgoctx

import (
	"path/filepath"
	"testing"

	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"
)

func TestParseWithKind_RelativePathAndForcedKind(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)

	ctx, err := ParseWithKind(nil, "widget.ts", "export const n = 1\n", tscore.ScriptKindJS, true)
	if err != nil {
		t.Fatalf("ParseWithKind: %v", err)
	}
	if !filepath.IsAbs(ctx.Path) {
		t.Fatalf("expected absolute path, got %q", ctx.Path)
	}
	if ctx.Source == nil || ctx.Source.ScriptKind != tscore.ScriptKindJS {
		t.Fatalf("forced ScriptKindJS not applied: %#v", ctx.Source)
	}
	// CurrentModuleSpecPath only strips a trailing ".ts" extension.
	if filepath.Ext(ctx.Path) != ".ts" {
		t.Fatalf("expected .ts input to stay .ts after absolutize, got %q", ctx.Path)
	}
	want := ctx.Path[:len(ctx.Path)-len(".ts")]
	if got := ctx.CurrentModuleSpecPath(); got != want {
		t.Fatalf("CurrentModuleSpecPath = %q want %q", got, want)
	}
}

func TestNodeText_NilNode(t *testing.T) {
	t.Parallel()
	ctx, err := ParseWithKind(nil, filepath.Join(t.TempDir(), "sample.ts"), "const x = 1\n", 0, false)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if got := ctx.NodeText(nil); got != "" {
		t.Fatalf("nil node = %q", got)
	}
}
