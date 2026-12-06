// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"golang.org/x/exp/errors/fmt"
)

func TestWithEntitiesAndExtraEntities_I10(t *testing.T) {
	t.Parallel()
	m := &ModuleManager{entities: []any{"keep"}}
	WithEntities("a", "b")(m)
	if len(m.entities) != 2 || m.entities[0] != "a" || m.entities[1] != "b" {
		t.Fatalf("WithEntities replace = %#v", m.entities)
	}
	WithExtraEntities("c")(m)
	if len(m.entities) != 3 || m.entities[0] != "a" || m.entities[1] != "b" || m.entities[2] != "c" {
		t.Fatalf("WithExtraEntities append = %#v", m.entities)
	}
}

func TestOperationOptionsContext_I10(t *testing.T) {
	t.Parallel()
	opts := OperationOptions{WithDemo: true, SkipWebShell: true, WebShellProfile: plan.WebShellProfileFull}
	ctx := WithOperationOptions(nil, opts)
	got := OperationOptionsFromContext(ctx)
	if !got.WithDemo || !got.SkipWebShell || got.WebShellProfile != plan.WebShellProfileFull {
		t.Fatalf("roundtrip = %#v", got)
	}
	if empty := OperationOptionsFromContext(nil); empty.WithDemo || empty.SkipWebShell || empty.WebShellProfile != "" {
		t.Fatalf("nil ctx = %#v", empty)
	}
	build := planBuildOptionsFromContext(ctx)
	if len(build) != 2 {
		t.Fatalf("plan build opts = %#v", build)
	}
	var applied plan.BuildOptions
	for _, opt := range build {
		if opt != nil {
			opt(&applied)
		}
	}
	if !applied.SkipWebShell || applied.WebShellProfile != plan.WebShellProfileFull {
		t.Fatalf("applied build opts = %#v", applied)
	}
	if none := planBuildOptionsFromContext(context.Background()); none != nil {
		t.Fatalf("empty opts should be nil, got %#v", none)
	}
}

func TestIsSQLiteLockError_I10(t *testing.T) {
	t.Parallel()
	if isSQLiteLockError(nil) {
		t.Fatal("nil should be false")
	}
	if !isSQLiteLockError(errors.New("database is locked")) {
		t.Fatal("locked")
	}
	if !isSQLiteLockError(fmt.Errorf("wrap: %w", errors.New("database is busy"))) {
		t.Fatal("busy")
	}
	if !isSQLiteLockError(errors.New("SQLITE_BUSY: locking protocol")) {
		t.Fatal("locking protocol")
	}
	if isSQLiteLockError(errors.New("connection refused")) {
		t.Fatal("unrelated")
	}
}

func TestEnsureOpIDInContext_I10(t *testing.T) {
	t.Parallel()
	ctx, opid := ensureOpIDInContext(nil)
	if strings.TrimSpace(opid) == "" {
		t.Fatal("expected new opid")
	}
	if got, ok := staging.OpIDFromContext(ctx); !ok || got != opid {
		t.Fatalf("stored opid = %q ok=%v", got, ok)
	}
	reuseCtx := staging.WithOpID(context.Background(), "fixed-opid")
	ctx2, opid2 := ensureOpIDInContext(reuseCtx)
	if opid2 != "fixed-opid" {
		t.Fatalf("reuse = %q", opid2)
	}
	if got, ok := staging.OpIDFromContext(ctx2); !ok || got != "fixed-opid" {
		t.Fatalf("reuse stored = %q ok=%v", got, ok)
	}
}
