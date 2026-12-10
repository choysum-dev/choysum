// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendbuilder

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	internalbackendplugin "github.com/choysum-dev/choysum/internal/esbplugins/backendplugin"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
)

func TestCoverageHookDefaults(t *testing.T) {
	resetBackendCoverageHookDefaults()
	if apiBuildFn == nil || stagingWriteFileAtomicFn == nil {
		t.Fatal("defaults not wired")
	}
}

func TestFormatEsbuildErrors_Branches(t *testing.T) {
	t.Parallel()
	loc := &api.Location{File: "a.ts", Line: 1, Column: 2, LineText: "x"}
	if err := formatEsbuildErrors([]api.Message{{Text: "one", Location: loc}}); err == nil || !strings.Contains(err.Error(), "a.ts") {
		t.Fatalf("loc err=%v", err)
	}
	if err := formatEsbuildErrors([]api.Message{{Text: ""}}); err == nil || !strings.Contains(err.Error(), "Unknown") {
		t.Fatalf("empty text err=%v", err)
	}
	if err := formatEsbuildErrors([]api.Message{{Text: "plain"}}); err == nil || err.Error() != "plain" {
		t.Fatalf("plain err=%v", err)
	}
	if err := formatEsbuildErrors([]api.Message{{Text: "second"}, {Text: "first"}}); err == nil || !strings.Contains(err.Error(), "second") {
		t.Fatalf("wrap err=%v", err)
	}
}

type nilWithContextBuilderScope struct {
	*builderTestScope
}

func (s *nilWithContextBuilderScope) WithContext(ctx context.Context) scope.Scope {
	_ = ctx
	return nil
}

func TestBindRuntimeState_NilWithContext(t *testing.T) {
	scope := &nilWithContextBuilderScope{builderTestScope: &builderTestScope{ctx: context.Background()}}
	b := &ModuleBuilder{runtimeScope: scope, module: &meta.Module{Name: "demo"}}
	restore := b.bindRuntimeState(context.Background())
	restore()
	if b.runtimeScope != scope {
		t.Fatal("nil WithContext should skip rebind")
	}
}

type errGetParserResultsPlugin struct {
	*internalbackendplugin.BackendPlugin
}

func (e *errGetParserResultsPlugin) GetParserResults() ([]*parser.ParserResult, error) {
	return nil, errors.New("get parser results failed")
}

func TestBuild_EmptyEntryGetParserResultsError(t *testing.T) {
	testRuntimeScope := newBuilderTestScope()
	mod := &meta.Module{Name: "demo", Path: t.TempDir()}
	plug := &errGetParserResultsPlugin{BackendPlugin: internalbackendplugin.NewBackendPlugin(testRuntimeScope, mod, "", internalbackendplugin.WithParser(fixedParser{})).(*internalbackendplugin.BackendPlugin)}
	b := &ModuleBuilder{runtimeScope: testRuntimeScope, module: mod, buildPlugin: plug}
	if _, err := b.build(&module.BuildResult{Module: mod}); err == nil || !strings.Contains(err.Error(), "get parser results failed") {
		t.Fatalf("err=%v", err)
	}
}

func TestPrebuild_GetParserResultsError(t *testing.T) {
	t.Cleanup(resetBackendCoverageHookDefaults)
	testRuntimeScope := newBuilderTestScope()
	entry := filepath.Join(t.TempDir(), "index.ts")
	_ = os.WriteFile(entry, []byte("export default class X {}\n"), 0o644)
	mod := &meta.Module{Name: "demo", ApplicationStr: "demo", Path: filepath.Dir(entry)}
	plug := &errGetParserResultsPlugin{BackendPlugin: internalbackendplugin.NewBackendPlugin(testRuntimeScope, mod, entry, internalbackendplugin.WithParser(fixedParser{
		result: &parser.ParserResult{Path: entry, RawContent: "export default class X{}"},
	})).(*internalbackendplugin.BackendPlugin)}
	apiBuildFn = func(api.BuildOptions) api.BuildResult { return api.BuildResult{} }
	b := &ModuleBuilder{runtimeScope: testRuntimeScope, module: mod, entryPoint: entry, prebuildPlugin: plug}
	if _, err := b.prebuild(); err == nil || !strings.Contains(err.Error(), "get parser results failed") {
		t.Fatalf("err=%v", err)
	}
}

func TestBuild_EmptyEntryAndEsbuildHooks(t *testing.T) {
	t.Cleanup(resetBackendCoverageHookDefaults)
	testRuntimeScope := newBuilderTestScope()
	mod := &meta.Module{Name: "demo", ApplicationStr: "demo", Path: t.TempDir()}
	failPlugin := internalbackendplugin.NewBackendPlugin(testRuntimeScope, mod, "", internalbackendplugin.WithParser(fixedParser{
		result: &parser.ParserResult{Path: "x.ts", RawContent: "export default class X{}"},
	}))
	builder := &ModuleBuilder{
		runtimeScope: testRuntimeScope,
		module:       mod,
		buildPlugin: failPlugin,
	}
	got, err := builder.build(&module.BuildResult{Module: mod})
	if err != nil || got == nil {
		t.Fatalf("empty entry build err=%v got=%#v", err, got)
	}

	apiBuildFn = func(api.BuildOptions) api.BuildResult {
		return api.BuildResult{Errors: []api.Message{{Text: ""}, {Text: "boom", Location: &api.Location{File: "e.ts", Line: 1, Column: 1}}}}
	}
	builder.entryPoint = filepath.Join(t.TempDir(), "index.ts")
	builder.buildPlugin = internalbackendplugin.NewBackendPlugin(testRuntimeScope, mod, builder.entryPoint, internalbackendplugin.WithParser(fixedParser{
		result: &parser.ParserResult{Path: builder.entryPoint, RawContent: "export default class X{}"},
	}))
	if _, err := builder.build(&module.BuildResult{Module: mod}); err == nil {
		t.Fatal("expected esbuild error")
	}
}

func TestBuild_PublishDistHooks(t *testing.T) {
	t.Cleanup(resetBackendCoverageHookDefaults)
	newBuilder := func() (*ModuleBuilder, string) {
		testRuntimeScope := newBuilderTestScope()
		entry := filepath.Join(t.TempDir(), "index.ts")
		_ = os.WriteFile(entry, []byte("export default class X {}\n"), 0o644)
		mod := &meta.Module{Name: "demo", ApplicationStr: "demo", Path: filepath.Dir(entry)}
		plug := internalbackendplugin.NewBackendPlugin(testRuntimeScope, mod, entry, internalbackendplugin.WithParser(fixedParser{
			result: &parser.ParserResult{Path: entry, RawContent: "export default class X{}"},
		}))
		return &ModuleBuilder{
			runtimeScope: testRuntimeScope,
			module:       mod,
			entryPoint:   entry,
			publishDist:  true,
			buildPlugin:  plug,
		}, filepath.Join(testRuntimeScope.cfg.DistPath, "apps", "demo", "index.js")
	}

	t.Run("marshal fallback define", func(t *testing.T) {
		builder, _ := newBuilder()
		jsonMarshalBackendEnvFn = func(any) ([]byte, error) { return nil, errors.New("marshal fail") }
		opts := builder.buildOptions(false)
		if opts.Define["import.meta.env"] != "{}" {
			t.Fatalf("define=%q", opts.Define["import.meta.env"])
		}
	})

	t.Run("publish error", func(t *testing.T) {
		builder, outPath := newBuilder()
		apiBuildFn = func(api.BuildOptions) api.BuildResult {
			return api.BuildResult{OutputFiles: []api.OutputFile{{Path: outPath, Contents: []byte("ok")}}}
		}
		stagingWriteFileAtomicFn = func(string, []byte, os.FileMode) error { return errors.New("publish fail") }
		if _, err := builder.build(&module.BuildResult{Module: builder.module}); err == nil || !strings.Contains(err.Error(), "publish fail") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("empty outputs mkdir only", func(t *testing.T) {
		builder, _ := newBuilder()
		stagingWriteFileAtomicFn = func(string, []byte, os.FileMode) error { return nil }
		apiBuildFn = func(api.BuildOptions) api.BuildResult { return api.BuildResult{OutputFiles: nil} }
		if _, err := builder.build(&module.BuildResult{Module: builder.module}); err != nil {
			t.Fatalf("empty outputs err=%v", err)
		}
	})
}


