// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jsexecutor

import (
	"errors"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/scope"
)

var errFactoryCreateForTest = errors.New("factory create failed")

func TestRegisterFactoryIgnoresEmptyNameAndNil(t *testing.T) {
	runtimeSnapshot, compilerSnapshot := snapshotExecutorFactories()
	t.Cleanup(func() { restoreExecutorFactories(runtimeSnapshot, compilerSnapshot) })

	RegisterRuntimeFactory("", func(runtimeScope scope.Scope, authenticator auth.Authenticator, opts ...Option) (JsExecutor, error) {
		t.Fatal("empty runtime factory name must not register")
		return nil, nil
	})
	RegisterRuntimeFactory("nil-runtime", nil)
	RegisterCompilerFactory("", func(runtimeScope scope.Scope, opts ...Option) (JsExecutor, error) {
		t.Fatal("empty compiler factory name must not register")
		return nil, nil
	})
	RegisterCompilerFactory("nil-compiler", nil)

	if RuntimeFactoryExists("") || CompilerFactoryExists("") {
		t.Fatal("empty factory names must not be registered")
	}
	if RuntimeFactoryExists("nil-runtime") || CompilerFactoryExists("nil-compiler") {
		t.Fatal("nil factories must not be registered")
	}
}

func TestNewRuntimeExecutorFactoryError(t *testing.T) {
	runtimeSnapshot, compilerSnapshot := snapshotExecutorFactories()
	t.Cleanup(func() { restoreExecutorFactories(runtimeSnapshot, compilerSnapshot) })

	const failingRuntime = "failing-runtime"
	RegisterRuntimeFactory(failingRuntime, func(runtimeScope scope.Scope, authenticator auth.Authenticator, opts ...Option) (JsExecutor, error) {
		return nil, errFactoryCreateForTest
	})
	RegisterCompilerFactory(failingRuntime, func(runtimeScope scope.Scope, opts ...Option) (JsExecutor, error) {
		return newTestExecutorWrapper(&factoryTestBackend{}), nil
	})

	runtimeScope := newFactoryTestScope(failingRuntime)
	_, err := NewRuntimeExecutor(runtimeScope, nil)
	if !errors.Is(err, errFactoryCreateForTest) {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestNewRuntimeExecutorRejectsNilExecutor(t *testing.T) {
	runtimeSnapshot, compilerSnapshot := snapshotExecutorFactories()
	t.Cleanup(func() { restoreExecutorFactories(runtimeSnapshot, compilerSnapshot) })

	const nilRuntime = "nil-runtime-result"
	RegisterRuntimeFactory(nilRuntime, func(runtimeScope scope.Scope, authenticator auth.Authenticator, opts ...Option) (JsExecutor, error) {
		return nil, nil
	})
	RegisterCompilerFactory(nilRuntime, func(runtimeScope scope.Scope, opts ...Option) (JsExecutor, error) {
		return newTestExecutorWrapper(&factoryTestBackend{}), nil
	})

	runtimeScope := newFactoryTestScope(nilRuntime)
	_, err := NewRuntimeExecutor(runtimeScope, nil)
	if err == nil {
		t.Fatal("expected error when runtime factory returns nil executor")
	}
	if !strings.Contains(err.Error(), "runtime executor factory returned nil executor") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestNewCompilerExecutorFactoryError(t *testing.T) {
	runtimeSnapshot, compilerSnapshot := snapshotExecutorFactories()
	t.Cleanup(func() { restoreExecutorFactories(runtimeSnapshot, compilerSnapshot) })

	const failingCompiler = "failing-compiler"
	RegisterRuntimeFactory(failingCompiler, func(runtimeScope scope.Scope, authenticator auth.Authenticator, opts ...Option) (JsExecutor, error) {
		return newTestExecutorWrapper(&factoryTestBackend{}), nil
	})
	RegisterCompilerFactory(failingCompiler, func(runtimeScope scope.Scope, opts ...Option) (JsExecutor, error) {
		return nil, errFactoryCreateForTest
	})

	runtimeScope := newFactoryTestScope(failingCompiler)
	_, err := NewCompilerExecutor(runtimeScope)
	if !errors.Is(err, errFactoryCreateForTest) {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestNewCompilerExecutorRejectsNilExecutor(t *testing.T) {
	runtimeSnapshot, compilerSnapshot := snapshotExecutorFactories()
	t.Cleanup(func() { restoreExecutorFactories(runtimeSnapshot, compilerSnapshot) })

	const nilCompiler = "nil-compiler-result"
	RegisterRuntimeFactory(nilCompiler, func(runtimeScope scope.Scope, authenticator auth.Authenticator, opts ...Option) (JsExecutor, error) {
		return newTestExecutorWrapper(&factoryTestBackend{}), nil
	})
	RegisterCompilerFactory(nilCompiler, func(runtimeScope scope.Scope, opts ...Option) (JsExecutor, error) {
		return nil, nil
	})

	runtimeScope := newFactoryTestScope(nilCompiler)
	_, err := NewCompilerExecutor(runtimeScope)
	if err == nil {
		t.Fatal("expected error when compiler factory returns nil executor")
	}
	if !strings.Contains(err.Error(), "compiler executor factory returned nil executor") {
		t.Fatalf("unexpected error: %v", err)
	}
}
