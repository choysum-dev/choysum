// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultjsexecutor

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	jsexecutor "github.com/choysum-dev/choysum/pkg/jsexecutor"
)

const guardRegisteredEngineName = "guard-registered-engine"

func TestDefaultFactoriesRejectUnregisteredEngine(t *testing.T) {
	t.Parallel()

	_, err := defaultRuntimeFactory(nil, nil)
	if err == nil || !strings.Contains(err.Error(), "not registered") {
		t.Fatalf("defaultRuntimeFactory(nil) err = %v", err)
	}

	_, err = defaultCompilerFactory(nil)
	if err == nil || !strings.Contains(err.Error(), "not registered") {
		t.Fatalf("defaultCompilerFactory(nil) err = %v", err)
	}
}

func TestBuildInternalOptionsSkipsEmptyValues(t *testing.T) {
	t.Parallel()

	opts := buildInternalOptions(
		nil,
		jsexecutor.WithLogger(nil),
		jsexecutor.WithJsScripts(),
		jsexecutor.WithMinPoolSize(0),
		jsexecutor.WithMaxPoolSize(0),
		jsexecutor.WithQueueSize(0),
		jsexecutor.WithThreadTTL(0),
		jsexecutor.WithMaxExecutions(0),
		jsexecutor.WithExecuteTimeout(0),
		jsexecutor.WithCreateThreshold(0),
		jsexecutor.WithCreateThreshold(2),
		jsexecutor.WithSelectThreshold(0),
		jsexecutor.WithSelectThreshold(2),
	)
	if len(opts) != 0 {
		t.Fatalf("empty factory options produced %d internal options", len(opts))
	}
}

func TestDefaultFactoriesApplyPositiveOptions(t *testing.T) {
	t.Parallel()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	script := &jsengine.JsScript{FileName: "boot.js", Content: "var ready = true;"}
	factoryOpts := []jsexecutor.Option{
		nil,
		jsexecutor.WithJsEngine(mockEngineFactory()),
		jsexecutor.WithLogger(logger),
		jsexecutor.WithJsScripts(script),
		jsexecutor.WithMinPoolSize(2),
		jsexecutor.WithMaxPoolSize(4),
		jsexecutor.WithQueueSize(8),
		jsexecutor.WithThreadTTL(time.Second),
		jsexecutor.WithMaxExecutions(9),
		jsexecutor.WithExecuteTimeout(time.Second),
		jsexecutor.WithCreateThreshold(0.25),
		jsexecutor.WithSelectThreshold(1),
	}

	runtimeExec, err := defaultRuntimeFactory(newExecutorTestScope(), nil, factoryOpts...)
	if err != nil {
		t.Fatalf("defaultRuntimeFactory() error = %v", err)
	}
	assertFactoryOptionsApplied(t, runtimeExec, logger, script)

	compilerExec, err := defaultCompilerFactory(newExecutorTestScope(), factoryOpts...)
	if err != nil {
		t.Fatalf("defaultCompilerFactory() error = %v", err)
	}
	assertFactoryOptionsApplied(t, compilerExec, logger, script)
}

func TestNewExecutorInstallsRegisteredJsEngineFactory(t *testing.T) {
	t.Parallel()

	jsengine.Register(guardRegisteredEngineName, func(provider jsengine.ScopeProvider, authenticator auth.Authenticator, _ ...jsengine.JsEngineOption) jsengine.JsEngineFactory {
		if provider == nil || provider(context.Background()) == nil {
			t.Fatal("registered engine factory received an empty scope provider")
		}
		if authenticator != nil {
			t.Fatal("expected the nil authenticator to be forwarded")
		}
		return mockEngineFactory()
	})

	runtimeScope := newExecutorTestScope()
	runtimeScope.cfg.Server.JsEngineFactory = guardRegisteredEngineName
	exec, err := newExecutor(runtimeScope, nil)
	if err != nil {
		t.Fatalf("newExecutor() error = %v", err)
	}
	if exec.engineFactory == nil {
		t.Fatal("registered engine factory was not installed")
	}
	engine, err := exec.engineFactory()
	if err != nil || engine == nil {
		t.Fatalf("installed factory engine=%v err=%v", engine, err)
	}
}

func assertFactoryOptionsApplied(t *testing.T, executor jsexecutor.JsExecutor, logger *slog.Logger, script *jsengine.JsScript) {
	t.Helper()

	impl, ok := executor.(*JsExecutor)
	if !ok || impl == nil {
		t.Fatalf("factory returned %T, want *JsExecutor", executor)
	}
	if impl.logger != logger {
		t.Fatal("factory logger was not installed")
	}
	if impl.engineFactory == nil {
		t.Fatal("factory engine was not installed")
	}
	gotScripts := impl.GetJsScripts()
	if len(gotScripts) != 1 || gotScripts[0] != script {
		t.Fatalf("scripts = %#v, want the provided boot script", gotScripts)
	}
	if impl.options.minPoolSize != 2 || impl.options.maxPoolSize != 4 || impl.options.queueSize != 8 {
		t.Fatalf("pool options = min %d max %d queue %d", impl.options.minPoolSize, impl.options.maxPoolSize, impl.options.queueSize)
	}
	if impl.options.threadTTL != time.Second || impl.options.maxExecutions != 9 || impl.options.executeTimeout != time.Second {
		t.Fatalf("lifetime options = ttl %s maxExec %d timeout %s", impl.options.threadTTL, impl.options.maxExecutions, impl.options.executeTimeout)
	}
	if impl.options.createThreshold != 0.25 || impl.options.selectThreshold != 1 {
		t.Fatalf("thresholds = create %v select %v", impl.options.createThreshold, impl.options.selectThreshold)
	}
	if info := impl.RuntimeInfo(); info.MinPoolSize != 2 || info.MaxPoolSize != 4 {
		t.Fatalf("RuntimeInfo() = min %d max %d", info.MinPoolSize, info.MaxPoolSize)
	}
}
