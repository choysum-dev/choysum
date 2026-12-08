// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package policy

import (
	"errors"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestResolveInstalledDependencies_NilModuleAndNilLoader(t *testing.T) {
	t.Parallel()
	deps, err := ResolveInstalledDependencies(func(name string) (*meta.Module, error) {
		t.Fatalf("loader should not run for nil module; name=%s", name)
		return nil, nil
	}, nil)
	if err != nil || deps != nil {
		t.Fatalf("nil module => deps=%v err=%v, want nil,nil", deps, err)
	}
	_, err = ResolveInstalledDependencies(nil, &meta.Module{Name: "core", DependsStr: []byte(`["auth"]`)})
	if err == nil || !strings.Contains(err.Error(), "dependency loader is nil") {
		t.Fatalf("nil loader error = %v", err)
	}
}

func TestResolveInstalledDependencies_LoadErrorAndNotInstalled(t *testing.T) {
	t.Parallel()
	_, err := ResolveInstalledDependencies(func(name string) (*meta.Module, error) {
		return nil, errors.New("boom")
	}, &meta.Module{Name: "core", DependsStr: []byte(`["auth"]`)})
	if err == nil || !strings.Contains(err.Error(), "error loading installed dependency auth") {
		t.Fatalf("load error = %v", err)
	}

	_, err = ResolveInstalledDependencies(func(name string) (*meta.Module, error) {
		return &meta.Module{Name: name, Status: meta.Uninstalled}, nil
	}, &meta.Module{Name: "core", DependsStr: []byte(`["auth"]`)})
	if err == nil || !strings.Contains(err.Error(), "dependency auth is not installed") {
		t.Fatalf("not-installed error = %v", err)
	}

	_, err = ResolveInstalledDependencies(func(name string) (*meta.Module, error) {
		return nil, nil
	}, &meta.Module{Name: "core", DependsStr: []byte(`["auth"]`)})
	if err == nil || !strings.Contains(err.Error(), "dependency auth is not installed") {
		t.Fatalf("nil installed dep error = %v", err)
	}
}

func TestResolveInstalledDependencies_EmptyDependsStrReturnsNoDeps(t *testing.T) {
	called := false
	deps, err := ResolveInstalledDependencies(func(name string) (*meta.Module, error) {
		called = true
		return &meta.Module{Name: name, Status: meta.Installed}, nil
	}, &meta.Module{Name: "core"})
	if err != nil {
		t.Fatalf("ResolveInstalledDependencies() error = %v", err)
	}
	if called {
		t.Fatal("loader should not be called when depends is empty")
	}
	if len(deps) != 0 {
		t.Fatalf("expected no dependencies, got %d", len(deps))
	}
}

func TestResolveInstalledDependencies_WhitespaceDependsStrReturnsNoDeps(t *testing.T) {
	called := false
	deps, err := ResolveInstalledDependencies(func(name string) (*meta.Module, error) {
		called = true
		return &meta.Module{Name: name, Status: meta.Installed}, nil
	}, &meta.Module{Name: "core", DependsStr: []byte("   ")})
	if err != nil {
		t.Fatalf("ResolveInstalledDependencies() error = %v", err)
	}
	if called {
		t.Fatal("loader should not be called when depends is whitespace")
	}
	if len(deps) != 0 {
		t.Fatalf("expected no dependencies, got %d", len(deps))
	}
}

func TestResolveInstalledDependencies_InvalidDependsStrReturnsError(t *testing.T) {
	_, err := ResolveInstalledDependencies(func(name string) (*meta.Module, error) {
		return &meta.Module{Name: name, Status: meta.Installed}, nil
	}, &meta.Module{Name: "core", DependsStr: []byte("[")})
	if err == nil || !strings.Contains(err.Error(), "error unmarshal depends") {
		t.Fatalf("expected unmarshal error, got %v", err)
	}
}

func TestResolveInstalledDependencies_ReturnsInstalledDeps(t *testing.T) {
	auth := &meta.Module{Name: "auth", Status: meta.Installed}
	web := &meta.Module{Name: "web", Status: meta.Installed}
	deps, err := ResolveInstalledDependencies(func(name string) (*meta.Module, error) {
		switch name {
		case "auth":
			return auth, nil
		case "web":
			return web, nil
		default:
			return nil, nil
		}
	}, &meta.Module{
		Name:       "core",
		DependsStr: []byte(`["auth", "web", "auth", "  ", ""]`),
	})
	if err != nil {
		t.Fatalf("ResolveInstalledDependencies() error = %v", err)
	}
	if len(deps) != 2 || deps[0] != auth || deps[1] != web {
		t.Fatalf("unexpected dependencies: %#v", deps)
	}
}
