// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"github.com/choysum-dev/choysum/pkg/scope"
	statepkg "github.com/choysum-dev/choysum/pkg/state"
)

type blankError struct{}

func (blankError) Error() string { return " " }

func TestSanitizeModuleIndexErrorPathAndBlank(t *testing.T) {
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), nil)

	dotPath := &os.PathError{Op: "stat", Path: ".", Err: os.ErrNotExist}
	if got := SanitizeModuleIndexError(runtimeScope, dotPath); got != "stat package.json" {
		t.Fatalf("dot path = %q", got)
	}

	noOp := &os.PathError{Op: "", Path: filepath.Join("mods", "package.json"), Err: os.ErrPermission}
	if got := SanitizeModuleIndexError(runtimeScope, noOp); got != "package.json" {
		t.Fatalf("empty op = %q", got)
	}

	if got := SanitizeModuleIndexError(runtimeScope, blankError{}); got != "package.json parsing failed" {
		t.Fatalf("blank error = %q", got)
	}
}

func TestTranslationTermOwnerEmptyInputs(t *testing.T) {
	mod := &meta.Module{Name: "web", Path: "/m/web", ApplicationStr: "web"}
	if owner := pickTranslationTermOwnerModule("", []*meta.Module{mod}); owner != nil {
		t.Fatalf("blank app owner = %#v", owner)
	}
	if owner := pickTranslationTermOwnerModule("web", nil); owner != nil {
		t.Fatalf("empty mods owner = %#v", owner)
	}

	got := appendTranslationTermOwnersFromInstalled(nil, []meta.Module{
		{Name: "blank", Path: "/m/blank", ApplicationStr: "  "},
	})
	if len(got) != 0 {
		t.Fatalf("blank application owners = %#v", got)
	}
}

func TestPrefetchInstallDropsEmptyAndRejectsBlankName(t *testing.T) {
	ctx := context.WithValue(context.Background(), prefetchedInstallModulesKey{}, "sentinel")
	got := WithPrefetchedInstallModules(ctx, map[string]*meta.Module{
		" ":  nil,
		"":   {Name: "skipped"},
		"ok": nil,
	})
	if got != ctx {
		t.Fatal("empty prefetch map did not return the same context")
	}
	if got.Value(prefetchedInstallModulesKey{}) != "sentinel" {
		t.Fatal("empty prefetch replaced the context value")
	}
	if PrefetchedInstallModulesFromContext(got) != nil {
		t.Fatal("blank entries were stored")
	}

	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), nil)
	_, err := PrefetchInstallModules(nil, runtimeScope, "  ")
	if err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("blank prefetch = %v", err)
	}
}

func TestModuleIndexWriteRetryNilContext(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	called := false
	err := withModuleIndexWriteRetry(nil, runtimeScope, runtimeScope.Session(), func(tx *scope.Session) error {
		called = true
		if tx == nil || tx.DB == nil {
			return errors.New("missing tx session")
		}
		return nil
	})
	if err != nil {
		t.Fatalf("retry: %v", err)
	}
	if !called {
		t.Fatal("write op was not called")
	}
}

func TestWithModuleManagerLeaseAcquireErrors(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	busy := &moduleIndexSyncTestLocker{acquireErr: statepkg.ErrLeaseBusy}
	manager := &ModuleManager{
		runtimeScope:  runtimeScope,
		lockerFactory: func(scope.Scope) statepkg.Locker { return busy },
		entities:      modmeta.CatalogEntities(),
	}
	err := manager.withModuleManagerLease(nil, func() error {
		t.Fatal("fn ran after a busy acquire")
		return nil
	})
	got, ok := err.(*oerrors.ChoysumError)
	if !ok {
		t.Fatalf("busy error = %T %v", err, err)
	}
	if got.GetCode() != "LEASE_CONFLICT" || got.GetMessage() != "lease is busy" {
		t.Fatalf("busy error = %s", got.Error())
	}
	wantRetry := fmt.Sprintf("%d", int64(moduleManagerLeaseTTL/time.Millisecond))
	if got.GetMetadata()["retry_after_ms"] != wantRetry {
		t.Fatalf("retry_after_ms = %q, want %q", got.GetMetadata()["retry_after_ms"], wantRetry)
	}

	boom := errors.New("locker down")
	other := &ModuleManager{
		runtimeScope:  runtimeScope,
		lockerFactory: func(scope.Scope) statepkg.Locker { return &moduleIndexSyncTestLocker{acquireErr: boom} },
		entities:      modmeta.CatalogEntities(),
	}
	err = other.withModuleManagerLease(context.Background(), func() error { return nil })
	if !errors.Is(err, boom) {
		t.Fatalf("acquire error = %v", err)
	}
}
