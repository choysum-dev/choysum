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

	wantAbs, err := filepath.Abs("widget.ts")
	if err != nil {
		t.Fatalf("Abs: %v", err)
	}
	ctx, err := ParseWithKind(nil, "widget.ts", "export const n = 1\n", tscore.ScriptKindJS, true)
	if err != nil {
		t.Fatalf("ParseWithKind: %v", err)
	}
	if ctx.Path != wantAbs {
		t.Fatalf("absolutized path = %q want %q", ctx.Path, wantAbs)
	}
	if ctx.Source == nil || ctx.Source.ScriptKind != tscore.ScriptKindJS {
		t.Fatalf("forced ScriptKindJS not applied: %#v", ctx.Source)
	}
	wantSpec := wantAbs[:len(wantAbs)-len(".ts")]
	if got := ctx.CurrentModuleSpecPath(); got != wantSpec {
		t.Fatalf("CurrentModuleSpecPath = %q want %q", got, wantSpec)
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
