// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type upgradeOriginStub struct {
	mod *meta.Module
	err error
}

func (s upgradeOriginStub) Peek(context.Context, string) (*meta.Module, error) {
	return s.mod, s.err
}
func (s upgradeOriginStub) Fetch(context.Context, string) (*meta.Module, error) {
	return s.mod, s.err
}
func (s upgradeOriginStub) ResolveInstallModule(ctx context.Context, input string) (*meta.Module, error) {
	return s.Fetch(ctx, input)
}
func (s upgradeOriginStub) Purge(context.Context, string) error { return nil }

func TestResolveUpgradeModuleFromOriginGuards(t *testing.T) {
	t.Parallel()
	runtimeScope := newLifecycleCommitTestScope(t)
	mgr := &ModuleManager{
		runtimeScope: runtimeScope,
		originCoordinatorFactory: func(scope.Scope) OriginCoordinator {
			return upgradeOriginStub{mod: nil, err: nil}
		},
	}

	if _, err := mgr.resolveUpgradeModuleFromOrigin(context.Background(), "  "); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("blank name = %v", err)
	}
	if _, err := mgr.resolveUpgradeModuleFromOrigin(nil, "auth"); err == nil || !strings.Contains(err.Error(), "not found in origin") {
		t.Fatalf("nil module peek = %v", err)
	}

	mgr.originCoordinatorFactory = func(scope.Scope) OriginCoordinator {
		return upgradeOriginStub{err: context.Canceled}
	}
	if _, err := mgr.resolveUpgradeModuleFromOrigin(context.Background(), "auth"); err == nil || !strings.Contains(err.Error(), "resolving module") {
		t.Fatalf("peek error wrap = %v", err)
	}
}
