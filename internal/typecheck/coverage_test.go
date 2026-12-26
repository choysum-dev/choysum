// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package typecheck

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/buke/typescript-go-internal/v7/pkg/ast"
	"github.com/buke/typescript-go-internal/v7/pkg/compiler"
	"github.com/buke/typescript-go-internal/v7/pkg/core"
	"github.com/buke/typescript-go-internal/v7/pkg/diagnostics"
	"github.com/buke/typescript-go-internal/v7/pkg/locale"
)

func TestCollectRootFiles_Validation(t *testing.T) {
	if _, err := CollectRootFiles(t.Context(), "  ", "demo", ScopeService); !errors.Is(err, ErrModulesPathRequired) {
		t.Fatalf("err = %v", err)
	}
	if _, err := CollectRootFiles(t.Context(), t.TempDir(), "", ScopeService); !errors.Is(err, ErrAppRequired) {
		t.Fatalf("err = %v", err)
	}
	if _, err := CollectRootFiles(t.Context(), t.TempDir(), "missing", ScopeService); !errors.Is(err, ErrNoRootFiles) {
		t.Fatalf("err = %v", err)
	}
	modules := t.TempDir()
	mustMkdir(t, filepath.Join(modules, "demo"))
	if _, err := CollectRootFiles(t.Context(), modules, "demo", Scope(99)); !errors.Is(err, ErrUnsupportedScope) {
		t.Fatalf("err = %v", err)
	}
}

func TestCollectRootFiles_EmptyApp(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	app := filepath.Join(modules, "demo")
	mustMkdir(t, app)
	if _, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService); !errors.Is(err, ErrNoRootFiles) {
		t.Fatalf("err = %v", err)
	}
}

func TestCollectRootFiles_ServiceExtras(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	app := filepath.Join(modules, "demo")
	mustMkdir(t, filepath.Join(app, "service", "node_modules", "pkg"))
	mustMkdir(t, filepath.Join(app, "service", "__tests__"))
	mustMkdir(t, filepath.Join(app, "service", "test"))
	mustMkdir(t, filepath.Join(app, "service", ".git", "objects"))
	mustWrite(t, filepath.Join(app, "env.d.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "skip.gen.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "ok.spec.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "ok.test.d.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "service", "a.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "service", "a.ts"), "export {};\n") // duplicate path via add
	mustWrite(t, filepath.Join(app, "service", "types.d.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "service", "skip.gen.d.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "service", "node_modules", "pkg", "x.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "service", "__tests__", "t.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "service", "test", "helper.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "service", ".git", "objects", "hidden.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, ".hidden.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "service", ".swap.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "readme.md"), "x\n")

	files, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService)
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(files, "\n")
	if !strings.Contains(joined, "env.d.ts") || !strings.Contains(joined, "types.d.ts") || !strings.Contains(joined, "a.ts") {
		t.Fatalf("missing expected files: %v", files)
	}
	if !strings.Contains(joined, "test/helper.ts") {
		t.Fatalf("singular test/ dir should be included: %v", files)
	}
	for _, ban := range []string{"skip.gen.ts", "skip.gen.d.ts", "node_modules/pkg/x.ts", ".git/objects/hidden.ts", ".hidden.ts", ".swap.ts"} {
		if strings.Contains(joined, ban) {
			t.Fatalf("unexpected %s in %v", ban, files)
		}
	}
	for _, want := range []string{"ok.spec.ts", "ok.test.d.ts", "__tests__/t.ts"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing test root %s in %v", want, files)
		}
	}
}

func TestCollectRootFiles_ReadDirError(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	app := filepath.Join(modules, "demo")
	mustMkdir(t, app)
	orig := readDir
	t.Cleanup(func() { readDir = orig })
	readDir = func(string) ([]os.DirEntry, error) {
		return nil, errors.New("readdir boom")
	}
	if _, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService); err == nil || !strings.Contains(err.Error(), "readdir boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestCollectRootFiles_AbsFallback(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	app := filepath.Join(modules, "demo")
	mustMkdir(t, filepath.Join(app, "service"))
	mustWrite(t, filepath.Join(app, "service", "a.ts"), "export {};\n")
	orig := absPath
	t.Cleanup(func() { absPath = orig })
	absPath = func(string) (string, error) {
		return "", errors.New("abs boom")
	}
	files, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 {
		t.Fatalf("files = %v", files)
	}
}

func TestCheck_MoreBranches(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	coreTypes := filepath.Join(modules, "core", "types")
	mustMkdir(t, coreTypes)
	mustWrite(t, filepath.Join(coreTypes, "$choysum.d.ts"), "export {};\n")
	mustMkdir(t, filepath.Join(repo, "as_dir"))
	mustWrite(t, filepath.Join(repo, "as_dir", "x"), "x")

	res, err := Check(nil, Options{ // nil ctx
		ModulesPath: modules,
		RepoRoot:    repo,
		App:         "demo",
		Overlays: map[string]string{
			filepath.ToSlash(filepath.Join(modules, "demo", "service", "math.ts")): "export const answer: number = 3;\n",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.HasErrors() {
		t.Fatalf("unexpected: %#v", res.Diagnostics)
	}
	if !fileExists(filepath.Join(coreTypes, "$choysum.d.ts")) {
		t.Fatal("expected ambient")
	}
	if fileExists(filepath.Join(repo, "as_dir")) {
		t.Fatal("directory must not count as fileExists")
	}
	files := []string{"a", "b"}
	files = appendUniqueSlash(files, "a")
	if len(files) != 2 {
		t.Fatalf("dedupe failed: %v", files)
	}
}

func TestCheck_OverlayAmbient(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	ambient := filepath.ToSlash(filepath.Join(modules, "core", "types", "$choysum.d.ts"))
	res, err := Check(t.Context(), Options{
		ModulesPath: modules,
		RepoRoot:    repo,
		App:         "demo",
		Overlays: map[string]string{
			ambient: "export {};\n",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.HasErrors() {
		t.Fatalf("unexpected: %#v", res.Diagnostics)
	}
	if fileExists(filepath.Join(modules, "core", "types", "$choysum.d.ts")) {
		t.Fatal("ambient should exist only via overlay")
	}
}

func TestCheck_ChoysumtestGlobalsOnDisk(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	globals := filepath.Join(modules, "core", "service", "integration", "choysumtest-globals.d.ts")
	mustMkdir(t, filepath.Dir(globals))
	// Declare a real choysumtest global and call it from a service test so Check
	// fails unless this ambient file is included as a program root.
	mustWrite(t, globals, "declare global {\n  function test(name: string, fn: () => void): void;\n}\nexport {};\n")
	mustWrite(t, filepath.Join(modules, "demo", "service", "uses_globals.test.ts"), "test('x', () => {});\n")
	res, err := Check(t.Context(), Options{
		ModulesPath: modules,
		RepoRoot:    repo,
		App:         "demo",
		Scope:       ScopeService,
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.HasErrors() {
		t.Fatalf("unexpected: %#v", res.Diagnostics)
	}
}

func TestCheck_OverlayOnlyRoots(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	mustMkdir(t, modules)
	mustWrite(t, filepath.Join(modules, "tsconfig.json"), `{"compilerOptions":{"paths":{"@/*":["./*"]}}}`)

	virtual := filepath.ToSlash(filepath.Join(modules, "demo", "service", "virtual.ts"))
	res, err := Check(t.Context(), Options{
		ModulesPath: modules,
		RepoRoot:    dir,
		App:         "demo",
		Overlays: map[string]string{
			virtual: "export const n: number = 1;\n",
			filepath.ToSlash(filepath.Join(modules, "demo", "web", "ui.ts")):            "export {};\n",
			filepath.ToSlash(filepath.Join(modules, "demo", "service", "test", "h.ts")): "export {};\n",
			filepath.ToSlash(filepath.Join(modules, "demo", "service", "skip.spec.ts")): "export {};\n",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.HasErrors() {
		t.Fatalf("unexpected: %#v", res.Diagnostics)
	}

	if _, err := Check(t.Context(), Options{
		ModulesPath: modules,
		RepoRoot:    dir,
		App:         "demo",
		Overlays: map[string]string{
			filepath.ToSlash(filepath.Join(modules, "demo", "web", "ui.ts")): "export {};\n",
		},
	}); !errors.Is(err, ErrNoRootFiles) {
		t.Fatalf("err = %v", err)
	}
}

func TestAppendOverlayRoots(t *testing.T) {
	modules := "/repo/modules"
	app := "demo"
	got := appendOverlayRoots(nil, modules, app, ScopeService, map[string]string{
		"/repo/modules/demo/index.ts":            "x",
		"/repo/modules/demo/service/a.ts":        "x",
		"/repo/modules/demo/service/nested/b.ts": "x",
		"/repo/modules/demo/web/ui.ts":           "x",
		"/repo/modules/demo/readme.md":           "x",
		"/repo/modules/demo/.hidden.ts":          "x",
		"/repo/modules/other/x.ts":               "x",
		"  ":                                     "x",
	}, true)
	joined := strings.Join(got, "\n")
	for _, want := range []string{"demo/index.ts", "service/a.ts", "service/nested/b.ts"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %s in %v", want, got)
		}
	}
	if strings.Contains(joined, "web/ui.ts") || strings.Contains(joined, "other/x.ts") ||
		strings.Contains(joined, "readme.md") || strings.Contains(joined, ".hidden.ts") {
		t.Fatalf("unexpected roots: %v", got)
	}
	if len(got) != 3 || !slices.IsSorted(got) {
		t.Fatalf("overlay roots must be sorted: %v", got)
	}
	if appendOverlayRoots([]string{"a"}, modules, app, Scope(99), map[string]string{"x": "y"}, true)[0] != "a" {
		t.Fatal("unsupported scope must be unchanged")
	}
	if appendOverlayRoots([]string{"a"}, modules, app, ScopeService, nil, true)[0] != "a" {
		t.Fatal("empty overlays must be unchanged")
	}

	// Case-insensitive / trimmed app matching.
	got = appendOverlayRoots(nil, "/Repo/Modules", " demo ", ScopeService, map[string]string{
		"/repo/modules/demo/service/a.ts": "x",
		"/Repo/Modules/demo/web/ui.ts":    "x",
	}, false)
	if len(got) != 1 || !strings.HasSuffix(strings.ToLower(got[0]), "/demo/service/a.ts") {
		t.Fatalf("case-insensitive overlay root = %v", got)
	}

	got = appendOverlayRoots(nil, modules, app, ScopeNoVue, map[string]string{
		"/repo/modules/demo/web/ui.ts":      "x",
		"/repo/modules/demo/web/Widget.tsx": "x",
		"/repo/modules/demo/web/skip.vue":   "x",
		"/repo/modules/demo/index.tsx":      "x",
		"/repo/modules/demo/service/x.tsx":  "x",
	}, true)
	joined = strings.Join(got, "\n")
	if !strings.Contains(joined, "web/ui.ts") || !strings.Contains(joined, "Widget.tsx") {
		t.Fatalf("NoVue overlays missing web roots: %v", got)
	}
	if strings.Contains(joined, "index.tsx") || strings.Contains(joined, "service/x.tsx") || strings.Contains(joined, "skip.vue") {
		t.Fatalf("unexpected NoVue overlay roots: %v", got)
	}

	// ScopeService must ignore .tsx overlays entirely.
	got = appendOverlayRoots(nil, modules, app, ScopeService, map[string]string{
		"/repo/modules/demo/web/Widget.tsx": "x",
		"/repo/modules/demo/index.tsx":      "x",
	}, true)
	if len(got) != 0 {
		t.Fatalf("ScopeService must skip tsx overlays: %v", got)
	}
	// ScopeAll: web .vue overlays include tests / __tests__ trees.
	got = appendOverlayRoots(nil, modules, app, ScopeAll, map[string]string{
		"/repo/modules/demo/web/Ok.vue":          "x",
		"/repo/modules/demo/web/__tests__/T.vue": "x",
		"/repo/modules/demo/web/tests/H.vue":     "x",
	}, true)
	joined = strings.Join(got, "\n")
	for _, want := range []string{"web/Ok.vue.ts", "web/__tests__/T.vue.ts", "web/tests/H.vue.ts"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("ScopeAll vue overlay roots missing %s: %v", want, got)
		}
	}

	// e2e overlays: .ts/.tsx kept; .vue skipped even under ScopeAll.
	got = appendOverlayRoots(nil, modules, app, ScopeAll, map[string]string{
		"/repo/modules/demo/e2e/smoke.spec.ts": "x",
		"/repo/modules/demo/e2e/Widget.tsx":    "x",
		"/repo/modules/demo/e2e/Skip.vue":      "x",
	}, true)
	joined = strings.Join(got, "\n")
	if !strings.Contains(joined, "e2e/smoke.spec.ts") || !strings.Contains(joined, "e2e/Widget.tsx") {
		t.Fatalf("e2e overlays missing ts roots: %v", got)
	}
	if strings.Contains(joined, "Skip.vue") {
		t.Fatalf("e2e must skip .vue overlays: %v", got)
	}

	// Nested skip dirs under e2e/web still apply (tmp/coverage/...).
	got = appendOverlayRoots(nil, modules, app, ScopeNoVue, map[string]string{
		"/repo/modules/demo/e2e/tmp/hidden.ts": "x",
		"/repo/modules/demo/web/tmp/hidden.ts": "x",
	}, true)
	if len(got) != 0 {
		t.Fatalf("tmp nested overlays must be skipped: %v", got)
	}
}

func TestCutPathPrefix(t *testing.T) {
	if _, ok := cutPathPrefix("ab", "ABCD/", false); ok {
		t.Fatal("short path must miss")
	}
	if _, ok := cutPathPrefix("/abcdef/x.ts", "/app/", false); ok {
		t.Fatal("wrong prefix must miss")
	}
	rel, ok := cutPathPrefix("/App/x.ts", "/app/", false)
	if !ok || rel != "x.ts" {
		t.Fatalf("got %q %v", rel, ok)
	}
}

func TestResolveOverlaysAgainstModules(t *testing.T) {
	modules := t.TempDir()
	got := resolveOverlaysAgainstModules(map[string]string{
		"demo/service/a.ts": "export {};\n",
		"  ":                "x",
		filepath.Join(modules, "demo", "index.ts"): "export {};\n",
	}, modules)
	if len(got) != 2 {
		t.Fatalf("got %#v", got)
	}
	relKey := normalizePathKey(filepath.Join(modules, "demo", "service", "a.ts"))
	if _, ok := got[relKey]; !ok {
		t.Fatalf("relative overlay not resolved: %#v", got)
	}
	if resolveOverlaysAgainstModules(nil, modules) != nil {
		t.Fatal("nil overlays")
	}
	if resolveOverlaysAgainstModules(map[string]string{"  ": "x", "": "y"}, modules) != nil {
		t.Fatal("whitespace-only overlays must be nil")
	}
}

func TestCollectRootFiles_Canceled(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	app := filepath.Join(modules, "demo")
	mustMkdir(t, filepath.Join(app, "service"))
	mustWrite(t, filepath.Join(app, "service", "a.ts"), "export {};\n")
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := CollectRootFiles(ctx, modules, "demo", ScopeService); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
	if _, err := CollectRootFiles(nil, modules, "demo", ScopeService); err != nil {
		t.Fatalf("nil ctx: %v", err)
	}

	// Cancel mid-walk.
	ctx, cancel = context.WithCancel(t.Context())
	origWalk := walkDir
	t.Cleanup(func() { walkDir = origWalk })
	walkDir = func(root string, fn fs.WalkDirFunc) error {
		cancel()
		return origWalk(root, fn)
	}
	if _, err := CollectRootFiles(ctx, modules, "demo", ScopeService); !errors.Is(err, context.Canceled) {
		t.Fatalf("mid-walk err = %v", err)
	}

	ctx, cancel = context.WithCancel(t.Context())
	origRead := readDir
	t.Cleanup(func() { readDir = origRead })
	readDir = func(name string) ([]os.DirEntry, error) {
		cancel()
		return origRead(name)
	}
	walkDir = origWalk
	if _, err := CollectRootFiles(ctx, modules, "demo", ScopeService); !errors.Is(err, context.Canceled) {
		t.Fatalf("mid-readdir err = %v", err)
	}
}

func TestCheck_CanceledBetweenPhases(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	orig := ctxErr
	t.Cleanup(func() { ctxErr = orig })
	for failAt := 2; failAt <= 6; failAt++ {
		n := 0
		target := failAt
		ctxErr = func(ctx context.Context) error {
			n++
			if n == target {
				return context.Canceled
			}
			return ctx.Err()
		}
		if _, err := Check(t.Context(), Options{ModulesPath: modules, RepoRoot: repo, App: "demo"}); !errors.Is(err, context.Canceled) {
			t.Fatalf("failAt=%d err=%v", failAt, err)
		}
	}
}

func TestNormalizePathKey_Abs(t *testing.T) {
	dir := t.TempDir()
	key := normalizePathKey(filepath.Join(dir, "a.ts"))
	if key == "" || strings.Contains(key, "\\") {
		t.Fatalf("key = %q", key)
	}
	if normalizePathKey("  ") != "" {
		t.Fatal("blank")
	}
}

func TestCheck_AbsErrors(t *testing.T) {
	orig := absPath
	t.Cleanup(func() { absPath = orig })
	calls := 0
	absPath = func(string) (string, error) {
		calls++
		if calls == 1 {
			return "", errors.New("modules abs")
		}
		return "/x", nil
	}
	if _, err := Check(t.Context(), Options{ModulesPath: "m", RepoRoot: "r", App: "a"}); err == nil || !strings.Contains(err.Error(), "modules abs") {
		t.Fatalf("err = %v", err)
	}
	calls = 0
	absPath = func(string) (string, error) {
		calls++
		if calls == 1 {
			return "/m", nil
		}
		return "", errors.New("repo abs")
	}
	if _, err := Check(t.Context(), Options{ModulesPath: "m", RepoRoot: "r", App: "a"}); err == nil || !strings.Contains(err.Error(), "repo abs") {
		t.Fatalf("err = %v", err)
	}
}

func TestCheck_CollectError(t *testing.T) {
	dir := t.TempDir()
	if _, err := Check(t.Context(), Options{ModulesPath: dir, RepoRoot: dir, App: "missing"}); !errors.Is(err, ErrNoRootFiles) {
		t.Fatalf("err = %v", err)
	}
}

func TestCheck_CanceledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := Check(ctx, Options{ModulesPath: "m", RepoRoot: "r", App: "a"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
}

func TestCheck_CanceledDuringDiagnostics(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	ctx, cancel := context.WithCancel(t.Context())
	orig := absPath
	t.Cleanup(func() { absPath = orig })
	calls := 0
	absPath = func(path string) (string, error) {
		abs, err := orig(path)
		calls++
		if calls >= 2 {
			cancel()
		}
		return abs, err
	}
	if _, err := Check(ctx, Options{ModulesPath: modules, RepoRoot: repo, App: "demo"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
}

func TestCollectDiagnostics_CancelPaths(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	opts, err := BuildCompilerOptions(modules, repo)
	if err != nil {
		t.Fatal(err)
	}
	files, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService)
	if err != nil {
		t.Fatal(err)
	}
	program, err := buildProgram(context.Background(), newHost(newTypecheckFS(nil)), files, modules, opts)
	if err != nil {
		t.Fatal(err)
	}

	orig := runProgramDiagnostics
	t.Cleanup(func() { runProgramDiagnostics = orig })

	ctx, cancel := context.WithCancel(t.Context())
	runProgramDiagnostics = func(context.Context, *compiler.Program) []*ast.Diagnostic {
		cancel()
		return nil
	}
	if _, err := collectDiagnostics(ctx, program); !errors.Is(err, context.Canceled) {
		t.Fatalf("soft cancel err = %v", err)
	}

	ctx, cancel = context.WithCancel(t.Context())
	runProgramDiagnostics = func(context.Context, *compiler.Program) []*ast.Diagnostic {
		cancel()
		panic("Checker was previously cancelled")
	}
	if _, err := collectDiagnostics(ctx, program); !errors.Is(err, context.Canceled) {
		t.Fatalf("panic cancel err = %v", err)
	}

	runProgramDiagnostics = func(context.Context, *compiler.Program) []*ast.Diagnostic {
		panic("boom")
	}
	defer func() {
		if r := recover(); r != "boom" {
			t.Fatalf("recover = %#v", r)
		}
	}()
	_, _ = collectDiagnostics(t.Context(), program)
	t.Fatal("expected panic")
}

func TestCheck_CollectDiagnosticsError(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	orig := runProgramDiagnostics
	t.Cleanup(func() { runProgramDiagnostics = orig })
	ctx, cancel := context.WithCancel(t.Context())
	runProgramDiagnostics = func(context.Context, *compiler.Program) []*ast.Diagnostic {
		cancel()
		panic("Checker was previously cancelled")
	}
	if _, err := Check(ctx, Options{ModulesPath: modules, RepoRoot: repo, App: "demo"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
}

func TestCollectRootFiles_StatErrors(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	app := filepath.Join(modules, "demo")
	mustMkdir(t, app)
	mustWrite(t, filepath.Join(app, "a.ts"), "export {};\n")

	orig := stat
	t.Cleanup(func() { stat = orig })

	stat = func(name string) (os.FileInfo, error) {
		if filepath.Base(name) == "demo" {
			return nil, errors.New("app stat boom")
		}
		return orig(name)
	}
	if _, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService); err == nil || !strings.Contains(err.Error(), "app stat boom") {
		t.Fatalf("err = %v", err)
	}

	stat = func(name string) (os.FileInfo, error) {
		if filepath.Base(name) == "service" {
			return nil, errors.New("service stat boom")
		}
		return orig(name)
	}
	if _, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService); err == nil || !strings.Contains(err.Error(), "service stat boom") {
		t.Fatalf("err = %v", err)
	}

	mustMkdir(t, filepath.Join(app, "service"))
	mustWrite(t, filepath.Join(app, "service", "s.ts"), "export {};\n")
	stat = func(name string) (os.FileInfo, error) {
		if filepath.Base(name) == "web" {
			return nil, errors.New("web stat boom")
		}
		return orig(name)
	}
	if _, err := CollectRootFiles(t.Context(), modules, "demo", ScopeNoVue); err == nil || !strings.Contains(err.Error(), "web stat boom") {
		t.Fatalf("err = %v", err)
	}

	stat = func(name string) (os.FileInfo, error) {
		if filepath.Base(name) == "e2e" {
			return nil, errors.New("e2e stat boom")
		}
		return orig(name)
	}
	if _, err := CollectRootFiles(t.Context(), modules, "demo", ScopeNoVue); err == nil || !strings.Contains(err.Error(), "e2e stat boom") {
		t.Fatalf("err = %v", err)
	}

	// service path exists but is a file → skipped (not an error), still collects app-root.
	appFileSvc := filepath.Join(modules, "demo_filesvc")
	mustMkdir(t, appFileSvc)
	mustWrite(t, filepath.Join(appFileSvc, "a.ts"), "export {};\n")
	mustWrite(t, filepath.Join(appFileSvc, "service"), "not a dir")
	stat = orig
	files, err := CollectRootFiles(t.Context(), modules, "demo_filesvc", ScopeService)
	if err != nil {
		t.Fatalf("file-as-service-dir: %v", err)
	}
	if len(files) == 0 {
		t.Fatal("expected app-root files when service is a file")
	}

	// App path exists but is a file → ErrNoRootFiles.
	modules2 := filepath.Join(dir, "modules2")
	mustMkdir(t, modules2)
	mustWrite(t, filepath.Join(modules2, "demo"), "not a dir")
	stat = orig
	if _, err := CollectRootFiles(t.Context(), modules2, "demo", ScopeService); !errors.Is(err, ErrNoRootFiles) {
		t.Fatalf("err = %v", err)
	}
}

func TestBuildCompilerOptions_BaseURLAndErrors(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	mustMkdir(t, filepath.Join(modules, "lib"))
	mustWrite(t, filepath.Join(modules, "tsconfig.json"), `{
  "compilerOptions": {
    "baseUrl": "lib",
    "paths": {
      "@abs/*": ["/abs/*"],
      "@rel/*": ["./rel/*"]
    }
  }
}
`)
	opts, err := BuildCompilerOptions(modules, dir)
	if err != nil {
		t.Fatal(err)
	}
	rel, ok := opts.Paths.Get("@rel/*")
	if !ok || len(rel) != 1 || !strings.HasSuffix(rel[0], "/lib/rel/*") {
		t.Fatalf("rel = %v", rel)
	}
	abs, ok := opts.Paths.Get("@abs/*")
	if !ok || abs[0] != "/abs/*" {
		t.Fatalf("abs = %v", abs)
	}
	if opts.PathsBasePath.AsString() != filepath.ToSlash(filepath.Join(modules, "lib")) {
		t.Fatalf("PathsBasePath = %q", opts.PathsBasePath)
	}

	mustWrite(t, filepath.Join(modules, "tsconfig.json"), "{ not json")
	if _, err := BuildCompilerOptions(modules, dir); err == nil || !strings.Contains(err.Error(), "parse") {
		t.Fatalf("err = %v", err)
	}

	mustWrite(t, filepath.Join(modules, "tsconfig.json"), `{"compilerOptions":{"paths":"bad"}}`)
	if _, err := BuildCompilerOptions(modules, dir); err == nil || !strings.Contains(err.Error(), "parse") {
		t.Fatalf("unmarshal err = %v", err)
	}
}

func TestBuildCompilerOptions_AbsBaseURL(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	base := filepath.Join(dir, "custom-base")
	mustMkdir(t, modules)
	mustMkdir(t, base)
	mustWrite(t, filepath.Join(modules, "tsconfig.json"), `{
  "compilerOptions": {
    "baseUrl": "`+filepath.ToSlash(base)+`",
    "paths": { "@x/*": ["x/*"] }
  }
}
`)
	opts, err := BuildCompilerOptions(modules, dir)
	if err != nil {
		t.Fatal(err)
	}
	if opts.PathsBasePath.AsString() != filepath.ToSlash(base) {
		t.Fatalf("PathsBasePath = %q want %q", opts.PathsBasePath, base)
	}
}

func TestRootedTypeRoots(t *testing.T) {
	if got := rootedTypeRoots(nil); got != nil {
		t.Fatalf("nil = %v", got)
	}
	if got := rootedTypeRoots([]string{}); got != nil {
		t.Fatalf("empty = %v", got)
	}
	dir := t.TempDir()
	got := rootedTypeRoots([]string{"", dir})
	if len(got) != 1 {
		t.Fatalf("roots = %v", got)
	}
	if got[0].AsString() != filepath.ToSlash(dir) {
		t.Fatalf("root = %q want %q", got[0].AsString(), filepath.ToSlash(dir))
	}
}

func TestResolveTypeRootsAndTypes(t *testing.T) {
	dir := t.TempDir()
	// Isolate from the developer's ~/.choysum typeRoots bridges.
	t.Setenv("CHOYSUM_HOME", t.TempDir())
	t.Setenv("CHOYSUM_TEST_TMP", "")
	origHome := userHomeDir
	t.Cleanup(func() { userHomeDir = origHome })
	userHomeDir = func() (string, error) { return filepath.Join(t.TempDir(), "no-home"), nil }
	local := filepath.Join(dir, "node_modules", "@types", "node")
	mustMkdir(t, local)
	roots := resolveTypeRoots(dir, dir)
	if len(roots) != 1 {
		t.Fatalf("roots = %v", roots)
	}
	if got := resolveCompilerTypes(dir, roots); len(got) != 1 || got[0] != "node" {
		t.Fatalf("types = %v", got)
	}
	if got := resolveCompilerTypes(dir, nil); got != nil {
		t.Fatalf("empty = %v", got)
	}

	fileNode := t.TempDir()
	mustWrite(t, filepath.Join(fileNode, "node"), "not a dir")
	if got := resolveCompilerTypes(dir, []string{fileNode}); got != nil {
		t.Fatalf("file named node must be ignored, got %v", got)
	}

	global := t.TempDir()
	mustMkdir(t, filepath.Join(global, "@types"))
	t.Setenv("CHOYSUM_NPM_GLOBAL_ROOT", global)
	roots = resolveTypeRoots(dir, dir)
	if len(roots) != 2 {
		t.Fatalf("roots with global = %v", roots)
	}
	t.Setenv("CHOYSUM_NPM_GLOBAL_ROOT", filepath.Join(dir, "missing-global"))
	roots = resolveTypeRoots(t.TempDir(), t.TempDir())
	if len(roots) != 0 {
		t.Fatalf("expected empty roots, got %v", roots)
	}

	fileAsTypes := t.TempDir()
	mustMkdir(t, filepath.Join(fileAsTypes, "node_modules"))
	mustWrite(t, filepath.Join(fileAsTypes, "node_modules", "@types"), "not a dir")
	if got := resolveTypeRoots(fileAsTypes, fileAsTypes); len(got) != 0 {
		t.Fatalf("file @types must be ignored, got %v", got)
	}
}

func TestResolveModulePathsForTest(t *testing.T) {
	_, modules := fixtureRoots(t, "service_ok")
	paths, base, err := ResolveModulePathsForTest(modules, filepath.Dir(modules))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := paths["@/*"]; !ok {
		t.Fatalf("expected @/* in %#v", paths)
	}
	if base == "" {
		t.Fatal("empty base")
	}
}

func TestHostLookupCaseInsensitive(t *testing.T) {
	overlays := normalizeOverlayMap(map[string]string{
		"/Foo/Bar.ts": "x",
	})
	if _, ok := lookupOverlay(overlays, "/foo/bar.ts", false); !ok {
		t.Fatal("expected case-insensitive hit")
	}
	if _, ok := lookupOverlay(overlays, "/other.ts", false); ok {
		t.Fatal("expected case-insensitive miss")
	}
	if _, ok := lookupOverlay(overlays, "/foo/bar.ts", true); ok {
		t.Fatal("expected case-sensitive miss")
	}
	if _, ok := lookupOverlay(nil, "/x", true); ok {
		t.Fatal("nil overlay")
	}
	if normalizePathKey("  ") != "" {
		t.Fatal("blank key")
	}
	if normalizeOverlayMap(nil) != nil {
		t.Fatal("nil map")
	}
	if normalizeOverlayMap(map[string]string{"  ": "x", "": "y"}) != nil {
		t.Fatal("blank-only overlays should normalize to nil")
	}
	if _, ok := lookupOverlay(map[string]string{"/a.ts": "x"}, "  ", true); ok {
		t.Fatal("blank lookup must miss")
	}
	h := newHost(newTypecheckFS(nil))
	if h == nil {
		t.Fatal("host")
	}
}

func TestReportAndResultBranches(t *testing.T) {
	FormatStderr(nil, []Diagnostic{{Message: "x"}})
	var buf strings.Builder
	FormatStderr(&buf, []Diagnostic{
		{Category: "error", Code: 1, Message: "no file"},
		{File: "a.ts", Category: "error", Code: 2, Message: "no loc"},
	})
	out := buf.String()
	if !strings.Contains(out, "<unknown>") || !strings.Contains(out, "a.ts - error TS2") {
		t.Fatalf("out = %q", out)
	}

	res := toResult([]*ast.Diagnostic{nil})
	if len(res.Diagnostics) != 0 {
		t.Fatalf("%#v", res.Diagnostics)
	}
	if (Result{}).HasErrors() {
		t.Fatal("empty has errors")
	}
	if (Result{Diagnostics: []Diagnostic{{Category: "warning"}}}).Err() != nil {
		t.Fatal("warning should not Err")
	}

	for _, c := range []diagnostics.Category{
		diagnostics.CategoryError,
		diagnostics.CategoryWarning,
		diagnostics.CategorySuggestion,
		diagnostics.CategoryMessage,
		diagnostics.Category(99),
	} {
		_ = normalizeCategory(c)
	}

	line, col := positionToLineColumn(nil, 0)
	if line != 0 || col != 0 {
		t.Fatalf("%d:%d", line, col)
	}
	line, col = positionToLineColumn(&ast.SourceFile{}, -1)
	if line != 0 || col != 0 {
		t.Fatalf("%d:%d", line, col)
	}
	origMap := fileLineMap
	t.Cleanup(func() { fileLineMap = origMap })
	fileLineMap = func(*ast.SourceFile) []core.TextPos { return nil }
	line, col = positionToLineColumn(&ast.SourceFile{}, 3)
	if line != 1 || col != 4 {
		t.Fatalf("empty map: %d:%d", line, col)
	}

	// SourceFile with empty ECMALineMap path via synthetic diagnostic mapping without file.
	d := mapASTDiagnostic(ast.NewDiagnostic(nil, core.NewTextRange(0, 1), diagnostics.Unterminated_string_literal))
	if d.File != "" || d.Message == "" {
		t.Fatalf("%#v", d)
	}
	_ = locale.Default
}

func TestProgram_NilContext(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	opts, err := BuildCompilerOptions(modules, repo)
	if err != nil {
		t.Fatal(err)
	}
	files, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService)
	if err != nil {
		t.Fatal(err)
	}
	program, err := buildProgram(context.Background(), newHost(newTypecheckFS(nil)), files, modules, opts)
	if err != nil {
		t.Fatal(err)
	}
	diags, err := collectDiagnostics(nil, program)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range diags {
		if d.Category().Name() == "error" {
			t.Fatalf("%s", d.Localize(locale.Default))
		}
	}
}

func TestValidateOptions_All(t *testing.T) {
	if err := validateOptions(Options{ModulesPath: "m", RepoRoot: "r"}); !errors.Is(err, ErrAppRequired) {
		t.Fatalf("%v", err)
	}
	if err := validateOptions(Options{ModulesPath: "m", App: "a"}); !errors.Is(err, ErrRepoRootRequired) {
		t.Fatalf("%v", err)
	}
}

func TestBuildCompilerOptions_MissingTsconfigDefaultAlias(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	mustMkdir(t, modules)
	opts, err := BuildCompilerOptions(modules, dir)
	if err != nil {
		t.Fatal(err)
	}
	targets, ok := opts.Paths.Get("@/*")
	if !ok || len(targets) == 0 {
		t.Fatal("expected default @/*")
	}
}

func TestCollectRootFiles_DedupAndWalkError(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	app := filepath.Join(modules, "demo")
	mustMkdir(t, filepath.Join(app, "service"))
	mustWrite(t, filepath.Join(app, "a.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "b.ts"), "export {};\n")
	mustWrite(t, filepath.Join(app, "service", "c.ts"), "export {};\n")

	origAbs := absPath
	t.Cleanup(func() { absPath = origAbs })
	absPath = func(string) (string, error) { return "/dedup", nil }
	files, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 || files[0] != "/dedup" {
		t.Fatalf("dedup files = %v", files)
	}

	absPath = origAbs
	origWalk := walkDir
	t.Cleanup(func() { walkDir = origWalk })
	walkDir = func(string, fs.WalkDirFunc) error {
		return errors.New("walk boom")
	}
	if _, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService); err == nil || !strings.Contains(err.Error(), "walk boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestCollectRootFiles_WalkCallbackError(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	app := filepath.Join(modules, "demo")
	mustMkdir(t, filepath.Join(app, "service"))
	mustWrite(t, filepath.Join(app, "service", "a.ts"), "export {};\n")

	origWalk := walkDir
	t.Cleanup(func() { walkDir = origWalk })
	walkDir = func(root string, fn fs.WalkDirFunc) error {
		return fn(root, nil, errors.New("entry boom"))
	}
	if _, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService); err == nil || !strings.Contains(err.Error(), "entry boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestShouldSkipTSFileName_Dts(t *testing.T) {
	if shouldSkipTSFileName("types.d.ts") {
		t.Fatal("ambient d.ts must not be skipped")
	}
	if shouldSkipTSFileName("ok.test.ts") || shouldSkipTSFileName("ok.spec.ts") ||
		shouldSkipTSFileName("ok.test.d.ts") || shouldSkipTSFileName("ok.spec.d.ts") {
		t.Fatal("unit/e2e test sources must not be skipped")
	}
	if !shouldSkipTSFileName("skip.gen.ts") || !shouldSkipTSFileName("x.gen.d.ts") {
		t.Fatal("generated sources must be skipped")
	}
	if !shouldSkipTSFileName(".hidden.ts") {
		t.Fatal("dotfiles must be skipped")
	}
}

func TestBuildCompilerOptions_ReadError(t *testing.T) {
	dir := t.TempDir()
	modules := filepath.Join(dir, "modules")
	mustMkdir(t, modules)
	orig := readFile
	t.Cleanup(func() { readFile = orig })
	readFile = func(string) ([]byte, error) {
		return nil, errors.New("read boom")
	}
	if _, err := BuildCompilerOptions(modules, dir); err == nil || !strings.Contains(err.Error(), "read boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestCheck_BuildCompilerOptionsError(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	orig := readFile
	t.Cleanup(func() { readFile = orig })
	readFile = func(string) ([]byte, error) {
		return nil, errors.New("opts boom")
	}
	if _, err := Check(t.Context(), Options{ModulesPath: modules, RepoRoot: repo, App: "demo"}); err == nil || !strings.Contains(err.Error(), "opts boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestCheck_BuildProgramError(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	ctx, cancel := context.WithCancel(t.Context())
	origErr := ctxErr
	origRead := readFile
	t.Cleanup(func() {
		ctxErr = origErr
		readFile = origRead
	})
	ctxErr = func(context.Context) error { return nil }
	readFile = func(name string) ([]byte, error) {
		cancel()
		return origRead(name)
	}
	if _, err := Check(ctx, Options{ModulesPath: modules, RepoRoot: repo, App: "demo"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
}
