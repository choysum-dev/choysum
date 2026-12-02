// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package e2e

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func writeTempE2EConfig(t *testing.T, modulesPath string) string {
	t.Helper()
	runDir := t.TempDir()
	distDir := filepath.Join(runDir, "dist")
	if err := os.MkdirAll(distDir, 0o755); err != nil {
		t.Fatalf("mkdir dist: %v", err)
	}
	configPath := filepath.Join(runDir, "config.yaml")
	configYAML := "default_choysum_path: \"" + filepath.Join(runDir, ".choysum") + "\"\n" +
		"modules_path: \"" + modulesPath + "\"\n" +
		"dist_path: \"" + distDir + "\"\n" +
		"log:\n  level: \"info\"\n" +
		"db:\n  dialect: \"sqlite\"\n  dsn: \"file:" + filepath.Join(runDir, "db.sqlite") + "?mode=rwc&_fk=1&_busy_timeout=60000&_journal_mode=WAL\"\n" +
		"server:\n  bindAddress: \"127.0.0.1\"\n  port: 18080\n  hotReload: false\n" +
		"compile:\n  production: false\n"
	if err := os.WriteFile(configPath, []byte(configYAML), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	return configPath
}

func setE2ETestChromiumPath(t *testing.T) {
	t.Helper()
	p := filepath.Join(t.TempDir(), "chromium-stub")
	if err := os.WriteFile(p, []byte(""), 0o755); err != nil {
		t.Fatalf("write chromium stub: %v", err)
	}
	t.Setenv("CHOYSUM_CHROMIUM_PATH", p)
}

func writeQJSSpec(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir specs: %v", err)
	}
	if err := os.WriteFile(path, []byte("import { test } from '@choysum/e2e';\ntest('sample', async () => {});\n"), 0o644); err != nil {
		t.Fatalf("write qjs spec: %v", err)
	}
}

func writePackageFile(t *testing.T, modulesPath, app, content string) {
	t.Helper()
	dir := filepath.Join(modulesPath, app)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir app dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(content), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
}

func TestRunModuleInputValidation(t *testing.T) {
	err := RunModule(context.Background(), RunOptions{})
	if err == nil || !strings.Contains(err.Error(), "module is required") {
		t.Fatalf("expected module required error, got %v", err)
	}

	err = RunModule(context.Background(), RunOptions{Module: "auth"})
	if err == nil || !strings.Contains(err.Error(), "modules_path is required") {
		t.Fatalf("expected modules path error, got %v", err)
	}

	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth","e2e":{"specs":"e2e"}}}`)
	err = RunModule(context.Background(), RunOptions{Module: "auth", ModulesPath: modulesPath, Scenarios: []string{"Bad Name"}})
	if err == nil || !strings.Contains(err.Error(), "invalid scenario") {
		t.Fatalf("expected invalid scenario error, got %v", err)
	}

	err = RunModule(context.Background(), RunOptions{Module: "missing", ModulesPath: modulesPath})
	if err == nil || !strings.Contains(err.Error(), "unknown module") {
		t.Fatalf("expected unknown module error, got %v", err)
	}

	err = RunModule(context.Background(), RunOptions{Module: "auth", ModulesPath: modulesPath, Scenarios: []string{""}})
	if err == nil || !strings.Contains(err.Error(), "scenario name cannot be empty") {
		t.Fatalf("expected empty scenario error, got %v", err)
	}
}

func TestRunModuleFastFailsWhenChromiumMissing(t *testing.T) {
	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth","e2e":{"specs":"e2e"}}}`)
	writeQJSSpec(t, filepath.Join(modulesPath, "auth", "e2e", "a.spec.ts"))

	oldRunOneScenarioHook := runOneScenarioHook
	runOneScenarioCalled := false
	runOneScenarioHook = func(ctx context.Context, opts RunOptions, packages map[string]*sourceModulePackage, scenario string) error {
		runOneScenarioCalled = true
		return nil
	}
	defer func() { runOneScenarioHook = oldRunOneScenarioHook }()

	t.Setenv("CHOYSUM_CHROMIUM_PATH", "")
	t.Setenv("CHOYSUM_HOME", t.TempDir())
	t.Setenv("CI", "true")
	t.Setenv("GITHUB_ACTIONS", "")

	err := RunModule(context.Background(), RunOptions{
		Module:      "auth",
		ModulesPath: modulesPath,
		WorkDir:     t.TempDir(),
		Stdout:      io.Discard,
		Stderr:      io.Discard,
	})
	if err == nil || !strings.Contains(err.Error(), "chromium binary not found") {
		t.Fatalf("expected chromium missing error, got %v", err)
	}
	for _, want := range []string{"CHOYSUM_CHROMIUM_PATH", "install Google Chrome or Chromium"} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("error %q missing %q", err.Error(), want)
		}
	}
	if runOneScenarioCalled {
		t.Fatalf("expected fast-fail before runOneScenario")
	}
}

func TestRunModuleFastFailsWhenIllegalMarks(t *testing.T) {
	setE2ETestChromiumPath(t)
	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth","e2e":{"specs":"e2e"}}}`)
	specsDir := filepath.Join(modulesPath, "auth", "e2e")
	if err := os.MkdirAll(specsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(specsDir, "bad.spec.ts"), []byte("import { test } from '@playwright/test';\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	oldRunOneScenarioHook := runOneScenarioHook
	runOneScenarioCalled := false
	runOneScenarioHook = func(ctx context.Context, opts RunOptions, packages map[string]*sourceModulePackage, scenario string) error {
		runOneScenarioCalled = true
		return nil
	}
	defer func() { runOneScenarioHook = oldRunOneScenarioHook }()

	err := RunModule(context.Background(), RunOptions{
		Module:      "auth",
		ModulesPath: modulesPath,
		WorkDir:     t.TempDir(),
		Stdout:      io.Discard,
		Stderr:      io.Discard,
	})
	if err == nil || !strings.Contains(err.Error(), "illegal marks") || !strings.Contains(err.Error(), "@playwright/test") {
		t.Fatalf("expected illegal marks error, got %v", err)
	}
	if runOneScenarioCalled {
		t.Fatalf("expected fast-fail before runOneScenario")
	}
}

func TestRunModuleFastFailsWhenFilterMatchesNone(t *testing.T) {
	setE2ETestChromiumPath(t)
	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth","e2e":{"specs":"e2e"}}}`)
	writeQJSSpec(t, filepath.Join(modulesPath, "auth", "e2e", "ok.spec.ts"))

	oldRunOneScenarioHook := runOneScenarioHook
	runOneScenarioCalled := false
	runOneScenarioHook = func(ctx context.Context, opts RunOptions, packages map[string]*sourceModulePackage, scenario string) error {
		runOneScenarioCalled = true
		return nil
	}
	defer func() { runOneScenarioHook = oldRunOneScenarioHook }()

	var stderr strings.Builder
	err := RunModule(context.Background(), RunOptions{
		Module:         "auth",
		ModulesPath:    modulesPath,
		WorkDir:        t.TempDir(),
		Stdout:         io.Discard,
		Stderr:         &stderr,
		SpecFilterArgs: []string{"no-match-at-all", "--headed"},
	})
	if err == nil || !strings.Contains(err.Error(), "no e2e specs found matching filter") {
		t.Fatalf("expected filter miss error, got %v", err)
	}
	if runOneScenarioCalled {
		t.Fatal("expected fail-fast before scenario setup")
	}
	if !strings.Contains(stderr.String(), "ignoring flag-looking args") {
		t.Fatalf("expected ignored-flag warning, stderr=%q", stderr.String())
	}
}

func TestRunModuleFastFailsWhenSpecsDirEmpty(t *testing.T) {
	setE2ETestChromiumPath(t)
	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth","e2e":{"specs":"e2e"}}}`)
	if err := os.MkdirAll(filepath.Join(modulesPath, "auth", "e2e"), 0o755); err != nil {
		t.Fatal(err)
	}

	oldRunOneScenarioHook := runOneScenarioHook
	runOneScenarioCalled := false
	runOneScenarioHook = func(ctx context.Context, opts RunOptions, packages map[string]*sourceModulePackage, scenario string) error {
		runOneScenarioCalled = true
		return nil
	}
	defer func() { runOneScenarioHook = oldRunOneScenarioHook }()

	err := RunModule(context.Background(), RunOptions{
		Module:      "auth",
		ModulesPath: modulesPath,
		WorkDir:     t.TempDir(),
		Stdout:      io.Discard,
		Stderr:      io.Discard,
	})
	if err == nil || !strings.Contains(err.Error(), "no e2e specs found") {
		t.Fatalf("expected empty-specs error, got %v", err)
	}
	if runOneScenarioCalled {
		t.Fatal("expected fail-fast before scenario setup")
	}
}

func TestRunModuleIllegalScanIgnoresSpecFilter(t *testing.T) {
	setE2ETestChromiumPath(t)
	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth","e2e":{"specs":"e2e"}}}`)
	writeQJSSpec(t, filepath.Join(modulesPath, "auth", "e2e", "ok.spec.ts"))
	bad := filepath.Join(modulesPath, "auth", "e2e", "bad.spec.ts")
	if err := os.WriteFile(bad, []byte("import { test } from '@playwright/test';\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	oldRunOneScenarioHook := runOneScenarioHook
	runOneScenarioCalled := false
	runOneScenarioHook = func(ctx context.Context, opts RunOptions, packages map[string]*sourceModulePackage, scenario string) error {
		runOneScenarioCalled = true
		return nil
	}
	defer func() { runOneScenarioHook = oldRunOneScenarioHook }()

	err := RunModule(context.Background(), RunOptions{
		Module:         "auth",
		ModulesPath:    modulesPath,
		WorkDir:        t.TempDir(),
		Stdout:         io.Discard,
		Stderr:         io.Discard,
		SpecFilterArgs: []string{"ok.spec.ts"},
	})
	if err == nil || !strings.Contains(err.Error(), "illegal marks") || !strings.Contains(err.Error(), bad) {
		t.Fatalf("expected illegal scan on unfiltered sibling, got %v", err)
	}
	if runOneScenarioCalled {
		t.Fatal("expected fail-fast before scenario setup")
	}
}

func TestRunModuleCanceledContextCleansResources(t *testing.T) {
	setE2ETestChromiumPath(t)
	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth","e2e":{"specs":"e2e"}}}`)
	writeQJSSpec(t, filepath.Join(modulesPath, "auth", "e2e", "cancel.spec.ts"))

	workDir := t.TempDir()
	tmpPath := t.TempDir()

	oldInstallForE2EHook := installForE2EHook
	oldApplyScenarioFixturesHook := applyScenarioFixturesHook
	oldSeedModuleIndexHook := seedModuleIndexHook
	oldStartServerHook := startServerHook
	oldWaitForHTTP200Hook := waitForHTTP200Hook
	oldRunE2EHostHook := runE2EHostHook
	defer func() {
		installForE2EHook = oldInstallForE2EHook
		applyScenarioFixturesHook = oldApplyScenarioFixturesHook
		seedModuleIndexHook = oldSeedModuleIndexHook
		startServerHook = oldStartServerHook
		waitForHTTP200Hook = oldWaitForHTTP200Hook
		runE2EHostHook = oldRunE2EHostHook
	}()

	installCalls := 0
	capturedRunDir := ""
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var stderr strings.Builder
	installForE2EHook = func(ctx context.Context, configPath string, moduleName string, withDemo bool) error {
		installCalls++
		capturedRunDir = filepath.Dir(configPath)
		cancel()
		return context.Canceled
	}
	applyScenarioFixturesHook = func(context.Context, string, []string, map[string]*sourceModulePackage, string, string, bool, io.Writer, *[]string) error {
		t.Fatalf("applyScenarioFixturesHook should not run after canceled install")
		return nil
	}
	seedModuleIndexHook = func(context.Context, string, map[string]*sourceModulePackage) error {
		t.Fatalf("seedModuleIndexHook should not run after canceled install")
		return nil
	}
	startServerHook = func(string, string, string, string) (*exec.Cmd, error) {
		t.Fatalf("startServerHook should not run after canceled install")
		return nil, nil
	}
	waitForHTTP200Hook = func(context.Context, string, time.Duration) error {
		t.Fatalf("waitForHTTP200Hook should not run after canceled install")
		return nil
	}
	runE2EHostHook = func(context.Context, RunOptions, string, string, string, []string) error {
		t.Fatalf("runE2EHostHook should not run after canceled install")
		return nil
	}

	err := RunModule(ctx, RunOptions{
		Module:      "auth",
		ModulesPath: modulesPath,
		TmpPath:     tmpPath,
		WorkDir:     workDir,
		Stdout:      io.Discard,
		Stderr:      &stderr,
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context canceled error, got %v", err)
	}
	if installCalls != 1 {
		t.Fatalf("expected exactly one install call before cancel exit, got %d", installCalls)
	}
	if strings.TrimSpace(capturedRunDir) == "" {
		t.Fatal("expected install hook to capture run dir")
	}
	if _, statErr := os.Stat(capturedRunDir); !os.IsNotExist(statErr) {
		t.Fatalf("expected run dir cleanup on cancel, stat err=%v", statErr)
	}
	if !strings.Contains(stderr.String(), "canceled stage=scenario module=auth scenario=default") {
		t.Fatalf("expected scenario cancellation stage log, got %q", stderr.String())
	}
}

func TestRunModuleCanceledContextFastFailLogsEntryStage(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	var stderr strings.Builder
	err := RunModule(ctx, RunOptions{Module: "auth", Stderr: &stderr, Stdout: io.Discard})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context canceled fast-fail, got %v", err)
	}
	if !strings.Contains(stderr.String(), "canceled stage=entry module=auth") {
		t.Fatalf("expected entry cancellation stage log, got %q", stderr.String())
	}
}

func TestDiscoverSourcePackagesAndResolveModules(t *testing.T) {
	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth","depends":["base"],"e2e":{"specs":"e2e/specs"}}}`)
	writePackageFile(t, modulesPath, "base", `{"name":"@choysum-dev/base","version":"0.0.0","choysum":{"moduleName":"base","application":"base"}}`)
	if err := os.WriteFile(filepath.Join(modulesPath, "README.md"), []byte("ignored"), 0o644); err != nil {
		t.Fatalf("write readme: %v", err)
	}

	packages, err := discoverSourcePackages(modulesPath)
	if err != nil {
		t.Fatalf("discoverSourcePackages error: %v", err)
	}
	if len(packages) != 2 {
		t.Fatalf("unexpected package count: %d", len(packages))
	}
	if packages["auth"] == nil || packages["auth"].DirName != "auth" {
		t.Fatalf("auth package not parsed correctly: %#v", packages["auth"])
	}

	mods, err := ResolveE2EModules(modulesPath)
	if err != nil {
		t.Fatalf("ResolveE2EModules error: %v", err)
	}
	if !reflect.DeepEqual(mods, []string{"auth"}) {
		t.Fatalf("unexpected e2e modules: %#v", mods)
	}
}

func TestResolveE2EModulesRequiresModulesPath(t *testing.T) {
	if _, err := ResolveE2EModules("  "); err == nil || !strings.Contains(err.Error(), "modules_path is required") {
		t.Fatalf("expected modules_path required error, got %v", err)
	}
}

func TestDiscoverSourcePackagesReadModulesDirError(t *testing.T) {
	missingModulesPath := filepath.Join(t.TempDir(), "missing")
	if _, err := discoverSourcePackages(missingModulesPath); err == nil || !strings.Contains(err.Error(), "read modules dir") {
		t.Fatalf("expected read modules dir error, got %v", err)
	}
}

func TestTopoClosureAndScenarioFixtures(t *testing.T) {
	manifests := map[string]*sourceModulePackage{
		"auth": {Depends: []string{"base"}},
		"base": {},
	}

	order, err := topoClosure("auth", manifests)
	if err != nil {
		t.Fatalf("topoClosure error: %v", err)
	}
	if !reflect.DeepEqual(order, []string{"base", "auth"}) {
		t.Fatalf("unexpected topo order: %#v", order)
	}

	full := map[string]*sourceModulePackage{
		"core": {},
		"task": {Depends: []string{"core"}},
		"meta": {Depends: []string{"core", "task"}, DirName: "meta"},
		"base": {Depends: []string{"core"}},
		"auth": {Depends: []string{"core", "base", "meta"}},
		"web":  {Depends: []string{"core", "auth", "meta"}},
	}
	runtimeOrder, err := e2eRuntimeClosure("meta", []string{"auth", "web"}, full)
	if err != nil {
		t.Fatalf("e2eRuntimeClosure error: %v", err)
	}
	wantRuntime := []string{"core", "task", "meta", "base", "auth", "web"}
	if !reflect.DeepEqual(runtimeOrder, wantRuntime) {
		t.Fatalf("e2eRuntimeClosure order = %#v, want %#v", runtimeOrder, wantRuntime)
	}
	_, err = e2eRuntimeClosure("meta", []string{"missing-host"}, full)
	if err == nil || !strings.Contains(err.Error(), "hostModules") {
		t.Fatalf("expected unknown hostModules error, got %v", err)
	}
	skipped, err := e2eRuntimeClosure("meta", []string{"", "meta", "web"}, full)
	if err != nil {
		t.Fatalf("e2eRuntimeClosure skip self/empty: %v", err)
	}
	if !reflect.DeepEqual(skipped, []string{"core", "task", "meta", "base", "auth", "web"}) {
		t.Fatalf("e2eRuntimeClosure skip self/empty = %#v", skipped)
	}
	if _, err := topoClosureRoots([]string{"", "meta"}, full); err != nil {
		t.Fatalf("topoClosureRoots empty root: %v", err)
	}
	withEmptyDep := map[string]*sourceModulePackage{
		"core": {},
		"meta": {Depends: []string{"", "core"}},
	}
	gotEmptyDep, err := topoClosureRoots([]string{"meta"}, withEmptyDep)
	if err != nil {
		t.Fatalf("topoClosureRoots empty depends entry: %v", err)
	}
	if !reflect.DeepEqual(gotEmptyDep, []string{"core", "meta"}) {
		t.Fatalf("topoClosureRoots empty depends = %#v", gotEmptyDep)
	}
	if got := e2eHostModules(&sourceModulePackage{E2E: &packageE2E{HostModules: []string{" auth ", "web", "auth", ""}}}); !reflect.DeepEqual(got, []string{"auth", "web"}) {
		t.Fatalf("e2eHostModules = %#v", got)
	}

	_, err = topoClosure("auth", map[string]*sourceModulePackage{"auth": {Depends: []string{"missing"}}})
	if err == nil || !strings.Contains(err.Error(), "missing dependency") {
		t.Fatalf("expected missing dependency error, got %v", err)
	}

	_, err = topoClosure("auth", map[string]*sourceModulePackage{"auth": {Depends: []string{"base"}}, "base": {Depends: []string{"auth"}}})
	if err == nil || !strings.Contains(err.Error(), "depends cycle") {
		t.Fatalf("expected cycle error, got %v", err)
	}

	m := &sourceModulePackage{E2E: &packageE2E{Scenarios: map[string]packageScene{
		"base":   {Fixtures: []string{"fixtures/base.json"}},
		"child":  {Extends: "base", Fixtures: []string{"fixtures/child.json"}},
		"broken": {Extends: "missing"},
	}}}

	paths, defined, err := resolveScenarioFixtures(m, "child")
	if err != nil || !defined {
		t.Fatalf("expected resolved fixtures, got defined=%v err=%v", defined, err)
	}
	if !reflect.DeepEqual(paths, []string{"fixtures/base.json", "fixtures/child.json"}) {
		t.Fatalf("unexpected fixtures: %#v", paths)
	}

	_, defined, err = resolveScenarioFixtures(m, "unknown")
	if err != nil || defined {
		t.Fatalf("unknown scenario should be undefined without error, defined=%v err=%v", defined, err)
	}

	_, _, err = resolveScenarioFixtures(m, "broken")
	if err == nil || !strings.Contains(err.Error(), "extends missing parent") {
		t.Fatalf("expected missing parent error, got %v", err)
	}

	envMod := &sourceModulePackage{E2E: &packageE2E{Scenarios: map[string]packageScene{
		"default": {BackendEnv: map[string]string{"SHARED": "from-default", "ONLY_DEFAULT": "1"}},
		"child": {
			Extends:    "default",
			BackendEnv: map[string]string{"SHARED": "from-child", "CHILD_ONLY": "yes"},
		},
		"grandchild": {
			Extends:    "child",
			BackendEnv: map[string]string{"SHARED": "from-grandchild"},
		},
		"broken": {Extends: "missing"},
	}}}
	env, err := resolveScenarioBackendEnv(envMod, "grandchild")
	if err != nil {
		t.Fatalf("resolveScenarioBackendEnv(grandchild): %v", err)
	}
	wantGrandchild := map[string]string{"SHARED": "from-grandchild", "ONLY_DEFAULT": "1", "CHILD_ONLY": "yes"}
	if !reflect.DeepEqual(env, wantGrandchild) {
		t.Fatalf("multi-level backendEnv merge = %#v, want %#v", env, wantGrandchild)
	}
	env, err = resolveScenarioBackendEnv(envMod, "child")
	if err != nil {
		t.Fatalf("resolveScenarioBackendEnv(child): %v", err)
	}
	wantEnv := map[string]string{"SHARED": "from-child", "ONLY_DEFAULT": "1", "CHILD_ONLY": "yes"}
	if !reflect.DeepEqual(env, wantEnv) {
		t.Fatalf("backendEnv merge = %#v, want %#v", env, wantEnv)
	}
	env, err = resolveScenarioBackendEnv(envMod, "unknown")
	if err != nil || len(env) != 0 {
		t.Fatalf("unknown scenario backendEnv = %#v err=%v", env, err)
	}
	_, err = resolveScenarioBackendEnv(envMod, "broken")
	if err == nil || !strings.Contains(err.Error(), "extends missing parent") {
		t.Fatalf("expected missing parent error for backendEnv, got %v", err)
	}

	for _, badKey := range []string{"", "BAD: KEY", "BAD\nkey", " CHOYSUM_X", "CHOYSUM_E2E_SKIP_RELOAD", "CHOYSUM_E2E_SKIP_INDEX_STALE_SYNC"} {
		badMod := &sourceModulePackage{E2E: &packageE2E{Scenarios: map[string]packageScene{
			"default": {BackendEnv: map[string]string{badKey: "1"}},
		}}}
		_, err = resolveScenarioBackendEnv(badMod, "default")
		if err == nil {
			t.Fatalf("expected error for backendEnv key %q", badKey)
		}
		if strings.HasPrefix(badKey, "CHOYSUM_E2E_SKIP_") {
			if !strings.Contains(err.Error(), "reserved") {
				t.Fatalf("expected reserved-key error for %q, got %v", badKey, err)
			}
		} else if !strings.Contains(err.Error(), "invalid backendEnv key") {
			t.Fatalf("expected invalid-key error for %q, got %v", badKey, err)
		}
	}

	cycleMod := &sourceModulePackage{E2E: &packageE2E{Scenarios: map[string]packageScene{
		"a": {Extends: "b"},
		"b": {Extends: "a"},
	}}}
	_, err = resolveScenarioBackendEnv(cycleMod, "a")
	if err == nil || !strings.Contains(err.Error(), "scenario extends cycle") {
		t.Fatalf("expected backendEnv extends cycle error, got %v", err)
	}

	nulMod := &sourceModulePackage{E2E: &packageE2E{Scenarios: map[string]packageScene{
		"default": {BackendEnv: map[string]string{"CHOYSUM_E2E_FORCE_LOCK_CONFLICT": "ok\x00bad"}},
	}}}
	_, err = resolveScenarioBackendEnv(nulMod, "default")
	if err == nil || !strings.Contains(err.Error(), "NUL byte") {
		t.Fatalf("expected NUL value error, got %v", err)
	}

	formatted := formatBackendEnvYAML(map[string]string{
		"CHOYSUM_E2E_FORCE_LOCK_CONFLICT": "true",
		"AAA":                             "1",
	})
	if formatted != "  \"AAA\": \"1\"\n  \"CHOYSUM_E2E_FORCE_LOCK_CONFLICT\": \"true\"\n" {
		t.Fatalf("unexpected formatBackendEnvYAML: %q", formatted)
	}
	hostile := formatBackendEnvYAML(map[string]string{"A": "x\ny\"z\\injected: 1"})
	if want := "  \"A\": \"x\\ny\\\"z\\\\injected: 1\"\n"; hostile != want {
		t.Fatalf("expected escaped YAML value %q, got %q", want, hostile)
	}
	if formatBackendEnvYAML(nil) != "" || formatBackendEnvYAML(map[string]string{}) != "" {
		t.Fatalf("expected empty YAML for empty backendEnv")
	}
}

func TestE2EUtilityHelpers(t *testing.T) {
	if level, err := resolveRuntimeLogLevel("", false); err != nil || level != "warn" {
		t.Fatalf("default runtime log level = %q, %v; want warn", level, err)
	}
	if level, err := resolveRuntimeLogLevel("", true); err != nil || level != "debug" {
		t.Fatalf("verbose runtime log level = %q, %v; want debug", level, err)
	}
	if level, err := resolveRuntimeLogLevel("info", false); err != nil || level != "info" {
		t.Fatalf("explicit runtime log level = %q, %v; want info", level, err)
	}
	if _, err := resolveRuntimeLogLevel("trace", false); err == nil {
		t.Fatalf("expected invalid runtime log level error")
	}

	h := randHex(8)
	if len(h) != 16 {
		t.Fatalf("unexpected randHex length: %d", len(h))
	}

	if p, err := pickFreePort(); err != nil || p <= 0 {
		t.Fatalf("pickFreePort failed: p=%d err=%v", p, err)
	}

	if !shouldSkipModuleDir("tmp") || !shouldSkipModuleDir(".choysum") || shouldSkipModuleDir("auth") {
		t.Fatalf("shouldSkipModuleDir cases failed")
	}

	repoRoot := t.TempDir()
	packagePath := filepath.Join(repoRoot, "package.json")
	if err := os.WriteFile(packagePath, []byte(`{"name":"@choysum-dev/auth","version":"1.2.3","choysum":{"moduleName":"auth","application":"auth"}}`), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	_, version, err := readPackageVersion(packagePath)
	if err != nil || version != "v1.2.3" {
		t.Fatalf("readPackageVersion got version=%q err=%v", version, err)
	}

	logFile := filepath.Join(t.TempDir(), "server.log")
	if err := os.WriteFile(logFile, []byte("line1\nline2\nline3\n"), 0o644); err != nil {
		t.Fatalf("write log file: %v", err)
	}
	tail := readLogTail(logFile, 16)
	if !strings.Contains(tail, "line3") {
		t.Fatalf("expected tail to contain latest line, got %q", tail)
	}
	wrapped := includeLogTail(context.DeadlineExceeded, logFile)
	if !strings.Contains(wrapped.Error(), "server log tail") {
		t.Fatalf("expected wrapped log tail error, got %v", wrapped)
	}

	runtimePath := filepath.Join(t.TempDir(), "runtime.json")
	info := runtimeInfo{PID: 1, Port: 8080, BaseURL: "http://127.0.0.1:8080"}
	writeRuntime(runtimePath, info)
	raw, err := os.ReadFile(runtimePath)
	if err != nil {
		t.Fatalf("read runtime file: %v", err)
	}
	var decoded runtimeInfo
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("decode runtime json: %v", err)
	}
	if decoded.Port != 8080 || decoded.PID != 1 {
		t.Fatalf("unexpected runtime info: %#v", decoded)
	}
}

func TestNewE2ERuntimeScopeIgnoresAmbientChoysumConfigEnv(t *testing.T) {
	modulesPath := t.TempDir()
	configPath := writeTempE2EConfig(t, modulesPath)
	t.Setenv("CHOYSUM_DB_DIALECT", "postgres")
	t.Setenv("CHOYSUM_DB_DSN", "postgres://ambient/db")

	runtimeScope, _, err := newE2ERuntimeScope(context.Background(), configPath)
	if err != nil {
		t.Fatalf("newE2ERuntimeScope error: %v", err)
	}

	dbOpts, ok := scope.DatabaseRuntimeOptionsFromScope(runtimeScope)
	if !ok {
		t.Fatalf("expected database runtime options")
	}
	if dbOpts.Dialect != "sqlite" {
		t.Fatalf("expected sqlite dialect from temp config, got %q", dbOpts.Dialect)
	}
	if !strings.Contains(dbOpts.DSN, "db.sqlite") {
		t.Fatalf("expected sqlite dsn from temp config, got %q", dbOpts.DSN)
	}
}

func TestFilteredE2EEnvDropsAmbientChoysumConfigOverrides(t *testing.T) {
	env := filteredE2EEnv([]string{
		"PATH=/usr/bin",
		"CHOYSUM_DB_DIALECT=postgres",
		"CHOYSUM_SERVER_HOT_RELOAD=true",
		"CHOYSUM_E2E_BASE_URL=http://127.0.0.1:18080",
	})
	joined := strings.Join(env, "\n")
	if strings.Contains(joined, "CHOYSUM_DB_DIALECT=postgres") {
		t.Fatalf("expected ambient db override to be removed, got %q", joined)
	}
	if strings.Contains(joined, "CHOYSUM_SERVER_HOT_RELOAD=true") {
		t.Fatalf("expected ambient server override to be removed, got %q", joined)
	}
	if !strings.Contains(joined, "CHOYSUM_E2E_BASE_URL=http://127.0.0.1:18080") {
		t.Fatalf("expected e2e env to be preserved, got %q", joined)
	}
	if !strings.Contains(joined, "PATH=/usr/bin") {
		t.Fatalf("expected unrelated env to be preserved, got %q", joined)
	}
}

func TestFilteredE2EEnv_EmptyAndMalformedEntries(t *testing.T) {
	if env := filteredE2EEnv(nil); env != nil {
		t.Fatalf("filteredE2EEnv(nil) = %#v, want nil", env)
	}

	filtered := filteredE2EEnv([]string{"MALFORMED", "CHOYSUM_TOKEN=abc", "CHOYSUM_E2E_TOKEN=ok"})
	joined := strings.Join(filtered, "\n")
	if !strings.Contains(joined, "MALFORMED") {
		t.Fatalf("expected malformed env entry to be preserved, got %q", joined)
	}
	if strings.Contains(joined, "CHOYSUM_TOKEN=abc") {
		t.Fatalf("expected CHOYSUM_ non-e2e env to be removed, got %q", joined)
	}
	if !strings.Contains(joined, "CHOYSUM_E2E_TOKEN=ok") {
		t.Fatalf("expected CHOYSUM_E2E_ env to be preserved, got %q", joined)
	}
}

func TestNewE2ERuntimeOptionsAndValidate(t *testing.T) {
	noPath := newE2ERuntimeOptions(scope.PathsRuntimeOptions{}, false)
	if noPath.modulesPath != "" {
		t.Fatalf("newE2ERuntimeOptions(no path).modulesPath = %q, want empty", noPath.modulesPath)
	}
	if err := noPath.Validate(); err == nil || !strings.Contains(err.Error(), "modulesPath is required") {
		t.Fatalf("Validate(no path) error = %v, want modulesPath required", err)
	}

	valid := newE2ERuntimeOptions(scope.PathsRuntimeOptions{ModulesPath: "/workspace/modules"}, true)
	if err := valid.Validate(); err != nil {
		t.Fatalf("Validate(valid path) error = %v", err)
	}

	blank := newE2ERuntimeOptions(scope.PathsRuntimeOptions{ModulesPath: "   "}, true)
	if err := blank.Validate(); err == nil || !strings.Contains(err.Error(), "modulesPath is required") {
		t.Fatalf("Validate(blank path) error = %v, want modulesPath required", err)
	}
}

func TestWriteE2EProgressAndRuntimeScopeValidation(t *testing.T) {
	writeE2EProgress(nil, "ignored %s", "output")

	var out strings.Builder
	writeE2EProgress(&out, "# %s %d\n", "prepare", 1)
	if out.String() != "# prepare 1\n" {
		t.Fatalf("writeE2EProgress() output = %q, want %q", out.String(), "# prepare 1\\n")
	}

	missingConfigPath := filepath.Join(t.TempDir(), "missing-config.yaml")
	if _, _, err := newE2ERuntimeScope(context.Background(), missingConfigPath); err == nil {
		t.Fatal("expected config load error for missing e2e config path")
	}
}

func TestWaitForHTTP200Timeout(t *testing.T) {
	err := waitForHTTP200(context.Background(), "http://127.0.0.1:1/readyz", 200*time.Millisecond)
	if err == nil {
		t.Fatalf("expected timeout error")
	}
}

func TestWaitForHTTP200SuccessAndIncludeLogTailFallback(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	err := waitForHTTP200(context.Background(), srv.URL, 2*time.Second)
	if err != nil {
		t.Fatalf("expected waitForHTTP200 success, got %v", err)
	}

	baseErr := errors.New("base")
	wrapped := includeLogTail(baseErr, filepath.Join(t.TempDir(), "missing.log"))
	if !errors.Is(wrapped, baseErr) {
		t.Fatalf("expected original error when log missing, got %v", wrapped)
	}
}

func TestInstallApplySeedConfigLoadErrors(t *testing.T) {
	ctx := context.Background()
	missing := filepath.Join(t.TempDir(), "missing-config.yaml")

	err := installForE2E(ctx, missing, "auth", false)
	if err == nil || !strings.Contains(err.Error(), "load temp config") {
		t.Fatalf("expected install config load error, got %v", err)
	}

	loaded := []string{}
	err = applyScenarioFixtures(ctx, missing, []string{"auth"}, map[string]*sourceModulePackage{}, "default", "auth", false, io.Discard, &loaded)
	if err == nil || !strings.Contains(err.Error(), "load temp config") {
		t.Fatalf("expected apply fixtures config load error, got %v", err)
	}

	err = seedModuleIndexForE2E(ctx, missing, map[string]*sourceModulePackage{})
	if err == nil || !strings.Contains(err.Error(), "load temp config") {
		t.Fatalf("expected seed module origin config load error, got %v", err)
	}
}

func TestStartAndStopServerBranches(t *testing.T) {
	workDir := t.TempDir()
	missingLogDir := filepath.Join(workDir, "missing", "server.log")
	_, err := startServer(workDir, filepath.Join(workDir, "config.yaml"), missingLogDir, "")
	if err == nil || !strings.Contains(err.Error(), "open log file") {
		t.Fatalf("expected open log file error, got %v", err)
	}

	logPath := filepath.Join(workDir, "server.log")
	_, err = startServer(workDir, filepath.Join(workDir, "config.yaml"), logPath, filepath.Join(workDir, "missing-binary"))
	if err == nil || !strings.Contains(err.Error(), "start server") {
		t.Fatalf("expected start server error, got %v", err)
	}

	stopServer(nil)
	stopServer(&exec.Cmd{})
}

func TestStopServerSignalsRunningProcess(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix process-group signaling is covered in !windows builds")
	}

	cmd := exec.Command("sleep", "30")
	setServerProcessAttrs(cmd)
	if err := cmd.Start(); err != nil {
		t.Fatalf("start process: %v", err)
	}

	done := make(chan struct{})
	go func() {
		stopServer(cmd)
		close(done)
	}()

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
		t.Fatal("stopServer did not return in time")
	}
}

func TestSignalServerProcessFallbackWithoutSetpgid(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fallback SIGTERM path is covered in !windows builds")
	}

	cmd := exec.Command("sleep", "30")
	if err := cmd.Start(); err != nil {
		t.Fatalf("start process: %v", err)
	}

	signalServerProcess(cmd)

	done := make(chan error, 1)
	go func() {
		done <- cmd.Wait()
	}()

	select {
	case <-time.After(5 * time.Second):
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
		t.Fatal("signalServerProcess fallback did not terminate process in time")
	case <-done:
	}
}

func TestServerProcessHelpersNilSafety(t *testing.T) {
	setServerProcessAttrs(nil)
	signalServerProcess(nil)
	signalServerProcess(&exec.Cmd{})
}

func TestSetServerProcessAttrsPreservesExistingSysProcAttr(t *testing.T) {
	original := &syscall.SysProcAttr{}
	cmd := &exec.Cmd{SysProcAttr: original}

	setServerProcessAttrs(cmd)

	if cmd.SysProcAttr != original {
		t.Fatalf("expected existing SysProcAttr pointer to be preserved")
	}
}

func TestApplyScenarioFixturesLogOnlyBranches(t *testing.T) {
	modulesPath := t.TempDir()
	configPath := writeTempE2EConfig(t, modulesPath)

	manifests := map[string]*sourceModulePackage{
		"auth": {
			DirName: "auth",
			E2E: &packageE2E{Scenarios: map[string]packageScene{
				"empty": {Fixtures: []string{}},
			}},
		},
		"base": {
			DirName: "base",
			E2E:     &packageE2E{Scenarios: map[string]packageScene{}},
		},
	}

	loaded := []string{}
	var stderr strings.Builder
	err := applyScenarioFixtures(context.Background(), configPath, []string{"auth", "base"}, manifests, "missing", "auth", true, &stderr, &loaded)
	if err != nil {
		t.Fatalf("applyScenarioFixtures missing scenario error: %v", err)
	}
	out := stderr.String()
	if !strings.Contains(out, "no fixtures loaded for module=auth scenario=missing") {
		t.Fatalf("expected target missing scenario log, got %q", out)
	}
	if !strings.Contains(out, "module=base scenario=missing not defined") {
		t.Fatalf("expected verbose dependency missing scenario log, got %q", out)
	}
	if len(loaded) != 0 {
		t.Fatalf("expected no loaded fixtures, got %#v", loaded)
	}

	stderr.Reset()
	err = applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, manifests, "empty", "auth", false, &stderr, &loaded)
	if err != nil {
		t.Fatalf("applyScenarioFixtures empty fixtures error: %v", err)
	}
	if !strings.Contains(stderr.String(), "module=auth scenario=empty defined but has no fixtures") {
		t.Fatalf("expected target empty fixtures log, got %q", stderr.String())
	}
}

func TestApplyScenarioFixturesFixturePathErrorUsesModuleRoot(t *testing.T) {
	modulesPath := t.TempDir()
	configPath := writeTempE2EConfig(t, modulesPath)

	manifests := map[string]*sourceModulePackage{
		"auth": {
			DirName: "auth",
			E2E: &packageE2E{Scenarios: map[string]packageScene{
				"default": {Fixtures: []string{"fixtures/missing.json"}},
			}},
		},
	}

	loaded := []string{}
	err := applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, manifests, "default", "auth", false, io.Discard, &loaded)
	if err == nil {
		t.Fatal("expected applyScenarioFixtures to fail for missing fixture path")
	}
	if len(loaded) != 0 {
		t.Fatalf("expected no loaded fixtures on error, got %#v", loaded)
	}
}

func TestInstallForE2EAndSeedModuleIndexRuntimeBranches(t *testing.T) {
	modulesPath := t.TempDir()
	configPath := writeTempE2EConfig(t, modulesPath)

	err := installForE2E(context.Background(), configPath, "missing-module", false)
	if err == nil {
		t.Fatalf("expected installForE2E to fail for missing module")
	}

	if err := os.MkdirAll(filepath.Join(modulesPath, "auth"), 0o755); err != nil {
		t.Fatalf("mkdir auth dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, "auth", "package.json"), []byte(`{"name":"@choysum-dev/auth","version":"1.0.0","choysum":{"moduleName":"auth","application":"auth"}}`), 0o644); err != nil {
		t.Fatalf("write auth package.json: %v", err)
	}

	manifests := map[string]*sourceModulePackage{
		"auth": {DirName: "auth"},
		"tmp":  {DirName: "tmp"},
	}
	err = seedModuleIndexForE2E(context.Background(), configPath, manifests)
	if err != nil {
		t.Fatalf("seedModuleIndexForE2E error: %v", err)
	}
}

func TestSeedModuleIndexForE2EMissingDBSession(t *testing.T) {
	oldHook := newE2ERuntimeScopeHook
	defer func() { newE2ERuntimeScopeHook = oldHook }()

	newE2ERuntimeScopeHook = func(ctx context.Context, configPath string) (scope.Scope, e2eRuntimeOptions, error) {
		return &nilDBE2EScope{}, e2eRuntimeOptions{modulesPath: filepath.Join(t.TempDir(), "modules")}, nil
	}

	err := seedModuleIndexForE2E(context.Background(), writeTempE2EConfig(t, t.TempDir()), map[string]*sourceModulePackage{})
	if err == nil || !strings.Contains(err.Error(), "missing db session") {
		t.Fatalf("seedModuleIndexForE2E() error = %v, want missing db session", err)
	}
}

func TestSeedModuleIndexForE2EAutoMigrateError(t *testing.T) {
	oldHook := newE2ERuntimeScopeHook
	defer func() { newE2ERuntimeScopeHook = oldHook }()

	newE2ERuntimeScopeHook = func(ctx context.Context, configPath string) (scope.Scope, e2eRuntimeOptions, error) {
		return &brokenAutoMigrateE2EScope{}, e2eRuntimeOptions{modulesPath: filepath.Join(t.TempDir(), "modules")}, nil
	}

	err := seedModuleIndexForE2E(context.Background(), writeTempE2EConfig(t, t.TempDir()), map[string]*sourceModulePackage{})
	if err == nil || !strings.Contains(err.Error(), "auto-migrate modmeta.ModuleSourceSnapshot") {
		t.Fatalf("seedModuleIndexForE2E() error = %v, want auto-migrate failure", err)
	}
}

func TestSeedModuleIndexForE2EUpsertError(t *testing.T) {
	oldHook := newE2ERuntimeScopeHook
	defer func() { newE2ERuntimeScopeHook = oldHook }()

	root := t.TempDir()
	modulesPath := filepath.Join(root, "modules")
	if err := os.MkdirAll(filepath.Join(modulesPath, "auth"), 0o755); err != nil {
		t.Fatalf("mkdir auth: %v", err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, "auth", "package.json"), []byte(`{"name":"@choysum-dev/auth","version":"1.0.0","choysum":{"moduleName":"auth","application":"auth"}}`), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	dbPath := filepath.Join(root, "seed-upsert.db")
	db, err := gorm.Open(sqlite.Open(dbPath), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&modmeta.ModuleSourceSnapshot{}); err != nil {
		t.Fatalf("auto migrate: %v", err)
	}
	if err := db.Exec(`
CREATE TRIGGER block_module_source_snapshot_insert
BEFORE INSERT ON meta_module_source_snapshot
BEGIN
  SELECT RAISE(ABORT, 'insert blocked');
END;`).Error; err != nil {
		t.Fatalf("create trigger: %v", err)
	}

	newE2ERuntimeScopeHook = func(ctx context.Context, configPath string) (scope.Scope, e2eRuntimeOptions, error) {
		return &fixedDBE2EScope{db: db}, e2eRuntimeOptions{modulesPath: modulesPath}, nil
	}

	err = seedModuleIndexForE2E(context.Background(), writeTempE2EConfig(t, root), map[string]*sourceModulePackage{
		"auth": {DirName: "auth"},
	})
	if err == nil || !strings.Contains(err.Error(), "upsert module origin") {
		t.Fatalf("seedModuleIndexForE2E() error = %v, want upsert module origin", err)
	}
}

type fixedDBE2EScope struct{ db *gorm.DB }

func (s *fixedDBE2EScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *fixedDBE2EScope) Transactor() scope.Transactor         { return fixedDBE2ETransactor{scope: s} }
func (s *fixedDBE2EScope) Session() *scope.Session              { return &scope.Session{DB: s.db} }
func (s *fixedDBE2EScope) WithContext(ctx context.Context) scope.Scope {
	return s
}
func (s *fixedDBE2EScope) Context() context.Context { return context.Background() }
func (s *fixedDBE2EScope) Logger() *slog.Logger     { return slog.Default() }

type fixedDBE2ETransactor struct{ scope *fixedDBE2EScope }

func (t fixedDBE2ETransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	return fn(t.scope, nil)
}
func (t fixedDBE2ETransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return fn(t.scope, nil)
}
func (t fixedDBE2ETransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrRequiresNewUnsupported
}
func (t fixedDBE2ETransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrNestedUnsupported
}

type brokenAutoMigrateE2EScope struct{}

func (s *brokenAutoMigrateE2EScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *brokenAutoMigrateE2EScope) Transactor() scope.Transactor {
	return brokenAutoMigrateE2ETransactor{}
}
func (s *brokenAutoMigrateE2EScope) WithContext(ctx context.Context) scope.Scope { return s }
func (s *brokenAutoMigrateE2EScope) Context() context.Context                    { return context.Background() }
func (s *brokenAutoMigrateE2EScope) Logger() *slog.Logger                        { return slog.Default() }
func (s *brokenAutoMigrateE2EScope) Session() *scope.Session {
	db, err := gorm.Open(sqlite.Open(filepath.Join(os.TempDir(), "broken-e2e-automigrate.db")), &gorm.Config{})
	if err != nil {
		panic(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		panic(err)
	}
	if err := sqlDB.Close(); err != nil {
		panic(err)
	}
	return &scope.Session{DB: db}
}

type brokenAutoMigrateE2ETransactor struct{}

func (brokenAutoMigrateE2ETransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	return fn(&brokenAutoMigrateE2EScope{}, nil)
}
func (brokenAutoMigrateE2ETransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return fn(&brokenAutoMigrateE2EScope{}, nil)
}
func (brokenAutoMigrateE2ETransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrRequiresNewUnsupported
}
func (brokenAutoMigrateE2ETransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrNestedUnsupported
}

type nilDBE2EScope struct{}

func (s *nilDBE2EScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *nilDBE2EScope) Transactor() scope.Transactor         { return nilDBE2ETransactor{} }
func (s *nilDBE2EScope) Session() *scope.Session              { return &scope.Session{} }
func (s *nilDBE2EScope) WithContext(ctx context.Context) scope.Scope {
	if ctx == nil {
		ctx = context.Background()
	}
	return s
}
func (s *nilDBE2EScope) Context() context.Context { return context.Background() }
func (s *nilDBE2EScope) Logger() *slog.Logger     { return slog.Default() }

type nilDBE2ETransactor struct{}

func (nilDBE2ETransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	return fn(&nilDBE2EScope{}, nil)
}
func (nilDBE2ETransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return fn(&nilDBE2EScope{}, nil)
}
func (nilDBE2ETransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrRequiresNewUnsupported
}
func (nilDBE2ETransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrNestedUnsupported
}

func TestCloneStringSlice(t *testing.T) {
	t.Parallel()
	if cloneStringSlice(nil) != nil {
		t.Fatal("nil in")
	}
	if cloneStringSlice([]string{}) != nil {
		t.Fatal("empty in")
	}
	in := []string{"a", "b"}
	out := cloneStringSlice(in)
	if !reflect.DeepEqual(out, in) {
		t.Fatalf("out=%#v", out)
	}
	in[0] = "z"
	if out[0] != "a" {
		t.Fatal("not a copy")
	}
}

func TestFixtureApplicationBranches(t *testing.T) {
	t.Parallel()
	if got := fixtureApplication(nil, "auth"); got != "auth" {
		t.Fatalf("nil scope=%q", got)
	}
	if got := fixtureApplication(nil, ""); got != "" {
		t.Fatalf("empty name=%q", got)
	}
	configPath := writeTempE2EConfig(t, t.TempDir())
	rs, _, err := newE2ERuntimeScope(context.Background(), configPath)
	if err != nil {
		t.Fatalf("scope: %v", err)
	}
	if got := fixtureApplication(rs, "missing-module"); got != "missing-module" {
		t.Fatalf("missing row=%q", got)
	}
	if err := rs.Session().DB.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if err := rs.Session().DB.Create(&meta.Module{
		Name: "auth", ApplicationStr: "customapp",
	}).Error; err != nil {
		t.Fatalf("seed module: %v", err)
	}
	if got := fixtureApplication(rs, "auth"); got != "customapp" {
		t.Fatalf("application=%q want customapp", got)
	}
	if err := rs.Session().DB.Create(&meta.Module{Name: "plain", ApplicationStr: ""}).Error; err != nil {
		t.Fatalf("seed plain module: %v", err)
	}
	if got := fixtureApplication(rs, "plain"); got != "plain" {
		t.Fatalf("empty ApplicationStr fallback=%q", got)
	}
}

type stubE2ERuntimeExecutor struct {
	scripts  []*jsengine.JsScript
	startErr error
	reload   func(...*jsengine.JsScript) error
}

func (s *stubE2ERuntimeExecutor) Execute(context.Context, *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	return nil, nil
}
func (s *stubE2ERuntimeExecutor) GetJsScripts() []*jsengine.JsScript { return s.scripts }
func (s *stubE2ERuntimeExecutor) SetJsScripts(scripts []*jsengine.JsScript) {
	s.scripts = scripts
}
func (s *stubE2ERuntimeExecutor) Reload(scripts ...*jsengine.JsScript) error {
	if s.reload != nil {
		return s.reload(scripts...)
	}
	return nil
}
func (s *stubE2ERuntimeExecutor) AppendJsScripts(...*jsengine.JsScript) {}
func (s *stubE2ERuntimeExecutor) Start() error                          { return s.startErr }
func (s *stubE2ERuntimeExecutor) Stop() error                           { return nil }

func TestInstallForE2E_runtimeExecutorHooks(t *testing.T) {
	configPath := writeTempE2EConfig(t, t.TempDir())
	prev := newE2ERuntimeExecutorHook
	defer func() { newE2ERuntimeExecutorHook = prev }()

	newE2ERuntimeExecutorHook = func(scope.Scope, auth.Authenticator, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
		return nil, errors.New("create boom")
	}
	if err := installForE2E(context.Background(), configPath, "auth", false); err == nil || !strings.Contains(err.Error(), "create runtime executor") {
		t.Fatalf("create err=%v", err)
	}

	newE2ERuntimeExecutorHook = func(scope.Scope, auth.Authenticator, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
		return &stubE2ERuntimeExecutor{startErr: errors.New("start boom")}, nil
	}
	if err := installForE2E(context.Background(), configPath, "auth", false); err == nil || !strings.Contains(err.Error(), "start runtime executor") {
		t.Fatalf("start err=%v", err)
	}
}

func TestApplyScenarioFixtures_runtimeExecutorHooks(t *testing.T) {
	modulesPath := t.TempDir()
	configPath := writeTempE2EConfig(t, modulesPath)
	manifests := map[string]*sourceModulePackage{"auth": {DirName: "auth"}}
	prev := newE2ERuntimeExecutorHook
	defer func() { newE2ERuntimeExecutorHook = prev }()

	newE2ERuntimeExecutorHook = func(scope.Scope, auth.Authenticator, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
		return nil, errors.New("fixture create boom")
	}
	loaded := []string{}
	err := applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, manifests, "default", "auth", false, io.Discard, &loaded)
	if err == nil || !strings.Contains(err.Error(), "create fixture runtime executor") {
		t.Fatalf("create err=%v", err)
	}

	newE2ERuntimeExecutorHook = func(scope.Scope, auth.Authenticator, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
		return &stubE2ERuntimeExecutor{startErr: errors.New("fixture start boom")}, nil
	}
	err = applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, manifests, "default", "auth", false, io.Discard, &loaded)
	if err == nil || !strings.Contains(err.Error(), "start fixture runtime executor") {
		t.Fatalf("start err=%v", err)
	}

	newE2ERuntimeExecutorHook = func(scope.Scope, auth.Authenticator, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
		return &stubE2ERuntimeExecutor{
			scripts: []*jsengine.JsScript{{FileName: "a.js", Content: "1"}},
			reload:  func(...*jsengine.JsScript) error { return errors.New("fixture reload boom") },
		}, nil
	}
	err = applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, manifests, "default", "auth", false, io.Discard, &loaded)
	if err == nil || !strings.Contains(err.Error(), "prepare fixture ORM runtime") {
		t.Fatalf("ensure runtime err=%v", err)
	}

	newE2ERuntimeExecutorHook = func(scope.Scope, auth.Authenticator, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
		return &stubE2ERuntimeExecutor{}, nil
	}
	prevCaller := installModeORMCallerHook
	defer func() { installModeORMCallerHook = prevCaller }()
	installModeORMCallerHook = func(jsexecutor.ScriptExecutor) importcaller.Caller { return nil }
	err = applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, manifests, "default", "auth", false, io.Discard, &loaded)
	if err == nil || !strings.Contains(err.Error(), "fixture ORM caller is nil") {
		t.Fatalf("nil caller err=%v", err)
	}
}
