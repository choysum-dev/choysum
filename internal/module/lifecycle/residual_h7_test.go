// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	statepkg "github.com/choysum-dev/choysum/pkg/state"
)

func TestPrefetchInstallModules_Guards_Residuals(t *testing.T) {
	t.Parallel()

	if _, err := PrefetchInstallModules(context.Background(), nil, "auth"); err == nil || !strings.Contains(err.Error(), "scope is nil") {
		t.Fatalf("nil scope: %v", err)
	}

	var nilManager *ModuleManager
	if _, err := nilManager.PrefetchInstallModules(context.Background(), "auth"); err == nil || !strings.Contains(err.Error(), "module manager is nil") {
		t.Fatalf("nil manager: %v", err)
	}
	if _, err := (&ModuleManager{}).PrefetchInstallModules(nil, "  "); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("empty input: %v", err)
	}
}

func TestPrefetchModuleStoreLookup_Residuals(t *testing.T) {
	t.Parallel()

	storePrefetchedModule(nil, "auth", &meta.Module{Name: "auth"})
	dst := map[string]*meta.Module{}
	storePrefetchedModule(dst, "  ", &meta.Module{Name: "auth"})
	storePrefetchedModule(dst, "auth", nil)
	if len(dst) != 0 {
		t.Fatalf("invalid stores should no-op, got %#v", dst)
	}
	mod := &meta.Module{Name: "auth"}
	storePrefetchedModule(dst, "auth", mod)
	if lookupPrefetchedModule(dst, "auth") != mod {
		t.Fatal("lookup miss")
	}
	if lookupPrefetchedModule(dst, "  ") != nil || lookupPrefetchedModule(nil, "auth") != nil {
		t.Fatal("empty/nil lookup should be nil")
	}
}

func TestWithLockerFactory_Nil_Residuals(t *testing.T) {
	t.Parallel()
	sentinel := statepkg.LockerFactory(func(scope.Scope) statepkg.Locker { return nil })
	m := &ModuleManager{lockerFactory: sentinel}
	WithLockerFactory(nil)(m)
	if m.lockerFactory == nil {
		t.Fatal("nil factory must preserve existing lockerFactory")
	}
}
