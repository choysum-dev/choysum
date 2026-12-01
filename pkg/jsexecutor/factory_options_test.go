// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jsexecutor

import (
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
)

func TestResolveFactoryOptionsAppliesWithHelpers(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	engineFactory := jsengine.JsEngineFactory(func() (jsengine.JsEngine, error) {
		return &factoryTestEngine{}, nil
	})
	scripts := []*jsengine.JsScript{{FileName: "boot", Content: "1"}}

	opts := ResolveFactoryOptions(
		nil,
		WithJsEngine(engineFactory),
		WithLogger(logger),
		WithJsScripts(scripts...),
		WithMinPoolSize(2),
		WithMaxPoolSize(4),
		WithQueueSize(8),
		WithThreadTTL(time.Second),
		WithMaxExecutions(10),
		WithExecuteTimeout(2*time.Second),
		WithCreateThreshold(0.5),
		WithSelectThreshold(0.75),
	)

	if opts.JsEngineFactory == nil || opts.Logger != logger {
		t.Fatalf("engine/logger not applied: %#v", opts)
	}
	if len(opts.JsScripts) != 1 || opts.JsScripts[0].FileName != "boot" {
		t.Fatalf("scripts = %#v", opts.JsScripts)
	}
	// cloneScripts copies the slice header only (element pointers are shared).
	scripts[0] = &jsengine.JsScript{FileName: "mutated"}
	if opts.JsScripts[0].FileName != "boot" {
		t.Fatalf("ResolveFactoryOptions must isolate the scripts slice, got %#v", opts.JsScripts[0])
	}
	if opts.MinPoolSize != 2 || opts.MaxPoolSize != 4 || opts.QueueSize != 8 {
		t.Fatalf("pool sizes = %#v", opts)
	}
	if opts.ThreadTTL != time.Second || opts.MaxExecutions != 10 || opts.ExecuteTimeout != 2*time.Second {
		t.Fatalf("ttl/exec/timeout = %#v", opts)
	}
	if opts.CreateThreshold != 0.5 || opts.SelectThreshold != 0.75 {
		t.Fatalf("thresholds = %#v", opts)
	}
}

func TestWithHelpersIgnoreZeroAndNilReceiver(t *testing.T) {
	WithJsEngine(nil)(nil)
	WithLogger(nil)(nil)
	keepOpts := &FactoryOptions{JsScripts: []*jsengine.JsScript{{FileName: "keep"}}}
	WithJsScripts()(keepOpts)
	if len(keepOpts.JsScripts) != 1 || keepOpts.JsScripts[0].FileName != "keep" {
		t.Fatalf("empty WithJsScripts mutated scripts: %#v", keepOpts.JsScripts)
	}
	WithJsScripts((&jsengine.JsScript{FileName: "x"}))(nil)

	opts := &FactoryOptions{MinPoolSize: 9, MaxPoolSize: 9, QueueSize: 9, ThreadTTL: time.Hour, MaxExecutions: 9, ExecuteTimeout: time.Hour, CreateThreshold: 0.2, SelectThreshold: 0.2}
	WithMinPoolSize(0)(opts)
	WithMaxPoolSize(0)(opts)
	WithQueueSize(0)(opts)
	WithThreadTTL(0)(opts)
	WithThreadTTL(-time.Second)(opts)
	WithMaxExecutions(0)(opts)
	WithExecuteTimeout(0)(opts)
	WithExecuteTimeout(-time.Second)(opts)
	WithCreateThreshold(0)(opts)
	WithCreateThreshold(1.1)(opts)
	WithSelectThreshold(0)(opts)
	WithSelectThreshold(1.1)(opts)
	if opts.MinPoolSize != 9 || opts.MaxPoolSize != 9 || opts.QueueSize != 9 || opts.ThreadTTL != time.Hour || opts.MaxExecutions != 9 || opts.ExecuteTimeout != time.Hour || opts.CreateThreshold != 0.2 || opts.SelectThreshold != 0.2 {
		t.Fatalf("zero/invalid options mutated payload: %#v", opts)
	}

	WithMinPoolSize(1)(nil)
	WithMaxPoolSize(1)(nil)
	WithQueueSize(1)(nil)
	WithThreadTTL(time.Second)(nil)
	WithMaxExecutions(1)(nil)
	WithExecuteTimeout(time.Second)(nil)
	WithCreateThreshold(0.5)(nil)
	WithSelectThreshold(0.5)(nil)
}

func TestCloneScriptsEmptyAndResolveFactoryName(t *testing.T) {
	if got := cloneScripts(nil); got != nil {
		t.Fatalf("cloneScripts(nil) = %#v", got)
	}
	if got := cloneScripts([]*jsengine.JsScript{}); got != nil {
		t.Fatalf("cloneScripts(empty) = %#v", got)
	}

	if got := resolveFactoryName(nil, "default"); got != "default" {
		t.Fatalf("nil scope = %q", got)
	}
	scopeWithoutServer := &factoryTestScope{cfg: &config.Config{}}
	if got := resolveFactoryName(scopeWithoutServer, "default"); got != "default" {
		t.Fatalf("no server opts = %q", got)
	}
	blank := newFactoryTestScope("   ")
	if got := resolveFactoryName(blank, "default"); got != "default" {
		t.Fatalf("blank factory name = %q", got)
	}
	named := newFactoryTestScope("custom")
	if got := resolveFactoryName(named, "default"); got != "custom" {
		t.Fatalf("named factory = %q", got)
	}
}
