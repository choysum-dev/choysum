// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package e2e

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestWriteE2ECanceledStageBranches(t *testing.T) {
	t.Parallel()
	writeE2ECanceledStage(nil, "entry", "auth", "", context.Canceled)
	writeE2ECanceledStage(io.Discard, "entry", "auth", "", nil)

	var out strings.Builder
	writeE2ECanceledStage(&out, "entry", "  ", "", context.Canceled)
	if !strings.Contains(out.String(), "module=unknown") || strings.Contains(out.String(), "scenario=") {
		t.Fatalf("empty module/scenario log = %q", out.String())
	}
	out.Reset()
	writeE2ECanceledStage(&out, "scenario", "auth", "default", context.Canceled)
	if !strings.Contains(out.String(), "scenario=default") {
		t.Fatalf("scenario log = %q", out.String())
	}
}

func TestRunModuleNilContextAndDiscoveryErrors(t *testing.T) {
	setE2ETestChromiumPath(t)

	err := RunModule(nil, RunOptions{Module: "auth", ModulesPath: t.TempDir(), Stdout: io.Discard, Stderr: io.Discard})
	if err == nil {
		t.Fatal("expected error from empty modules dir")
	}

	missing := filepath.Join(t.TempDir(), "missing-modules")
	err = RunModule(context.Background(), RunOptions{Module: "auth", ModulesPath: missing, Stdout: io.Discard, Stderr: io.Discard})
	if err == nil || !strings.Contains(err.Error(), "read modules dir") {
		t.Fatalf("discover error = %v", err)
	}

	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth"}}`)
	err = RunModule(context.Background(), RunOptions{Module: "auth", ModulesPath: modulesPath, Stdout: io.Discard, Stderr: io.Discard})
	if err == nil || !strings.Contains(strings.ToLower(err.Error()), "e2e") {
		t.Fatalf("no e2e specs = %v", err)
	}

	writePackageFile(t, modulesPath, "web", `{"name":"@choysum-dev/web","version":"0.0.0","choysum":{"moduleName":"web","application":"web","e2e":{"specs":"../outside"}}}`)
	err = RunModule(context.Background(), RunOptions{Module: "web", ModulesPath: modulesPath, Stdout: io.Discard, Stderr: io.Discard})
	if err == nil || !strings.Contains(err.Error(), "invalid package.json choysum.e2e.specs") {
		t.Fatalf("invalid specs = %v", err)
	}
}

func TestRunModuleTimeoutCanceledStage(t *testing.T) {
	setE2ETestChromiumPath(t)
	modulesPath := t.TempDir()
	writePackageFile(t, modulesPath, "auth", `{"name":"@choysum-dev/auth","version":"0.0.0","choysum":{"moduleName":"auth","application":"auth","e2e":{"specs":"e2e"}}}`)
	writeQJSSpec(t, filepath.Join(modulesPath, "auth", "e2e", "ok.spec.ts"))

	old := runOneScenarioHook
	defer func() { runOneScenarioHook = old }()
	runOneScenarioHook = func(context.Context, RunOptions, map[string]*sourceModulePackage, string) error {
		return context.Canceled
	}

	var stderr strings.Builder
	err := RunModule(context.Background(), RunOptions{
		Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(),
		Timeout: time.Minute, Stdout: io.Discard, Stderr: &stderr,
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
	if !strings.Contains(stderr.String(), "canceled stage=scenario module=auth scenario=default") {
		t.Fatalf("stderr=%q", stderr.String())
	}
}

func TestResolveE2EModulesDiscoverError(t *testing.T) {
	t.Parallel()
	if _, err := ResolveE2EModules(filepath.Join(t.TempDir(), "missing")); err == nil || !strings.Contains(err.Error(), "read modules dir") {
		t.Fatalf("err=%v", err)
	}
}

func TestResolveE2ESpecsDirNilPackage(t *testing.T) {
	t.Parallel()
	if _, err := resolveE2ESpecsDir(t.TempDir(), "auth", nil); err == nil || !strings.Contains(strings.ToLower(err.Error()), "e2e") {
		t.Fatalf("err=%v", err)
	}
}

func TestDiscoverSourcePackagesSkipMissingPackageJSON(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	if err := os.MkdirAll(filepath.Join(modulesPath, "empty"), 0o755); err != nil {
		t.Fatal(err)
	}
	writePackageFile(t, modulesPath, "ok", `{"name":"@choysum-dev/ok","choysum":{"moduleName":"ok"}}`)
	packages, err := discoverSourcePackages(modulesPath)
	if err != nil {
		t.Fatalf("err=%v", err)
	}
	if packages["ok"] == nil || packages["empty"] != nil {
		t.Fatalf("packages=%#v", packages)
	}
}

func TestDiscoverSourcePackagesParseError(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	badDir := filepath.Join(modulesPath, "bad")
	if err := os.MkdirAll(badDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(badDir, "package.json"), []byte("{not-json"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := discoverSourcePackages(modulesPath); err == nil || !strings.Contains(err.Error(), "parse") {
		t.Fatalf("err=%v", err)
	}
}

func TestResolveScenarioFixturesCycleEmptyAndInvalid(t *testing.T) {
	t.Parallel()
	cycle := &sourceModulePackage{E2E: &packageE2E{Scenarios: map[string]packageScene{
		"a": {Extends: "b"},
		"b": {Extends: "a"},
	}}}
	if _, _, err := resolveScenarioFixtures(cycle, "a"); err == nil || !strings.Contains(err.Error(), "scenario extends cycle") {
		t.Fatalf("cycle err=%v", err)
	}

	paths, defined, err := resolveScenarioFixtures(&sourceModulePackage{E2E: &packageE2E{Scenarios: map[string]packageScene{
		"default": {Fixtures: []string{"", ".", "  ", "fixtures/ok.json"}},
	}}}, "default")
	if err != nil || !defined || len(paths) != 1 || paths[0] != "fixtures/ok.json" {
		t.Fatalf("empty skip paths=%v defined=%v err=%v", paths, defined, err)
	}

	if _, _, err := resolveScenarioFixtures(&sourceModulePackage{E2E: &packageE2E{Scenarios: map[string]packageScene{
		"default": {Fixtures: []string{"/abs/path.json"}},
	}}}, "default"); err == nil || !strings.Contains(err.Error(), "invalid fixture path") {
		t.Fatalf("abs err=%v", err)
	}
	if _, _, err := resolveScenarioFixtures(&sourceModulePackage{E2E: &packageE2E{Scenarios: map[string]packageScene{
		"default": {Fixtures: []string{"../escape.json"}},
	}}}, "default"); err == nil || !strings.Contains(err.Error(), "invalid fixture path") {
		t.Fatalf("escape err=%v", err)
	}
}

func TestShouldSkipAndReadPackageVersionGuards(t *testing.T) {
	t.Parallel()
	if !shouldSkipModuleDir("") {
		t.Fatal("empty name should skip")
	}

	missing := filepath.Join(t.TempDir(), "missing.json")
	if _, _, err := readPackageVersion(missing); err == nil {
		t.Fatal("expected read error")
	}
	bad := filepath.Join(t.TempDir(), "bad.json")
	if err := os.WriteFile(bad, []byte("{"), 0o644); err != nil {
		t.Fatal(err)
	}
	if data, ver, err := readPackageVersion(bad); err == nil || len(data) == 0 || ver != "" {
		t.Fatalf("unmarshal err data=%q ver=%q err=%v", data, ver, err)
	}
	noVer := filepath.Join(t.TempDir(), "nover.json")
	if err := os.WriteFile(noVer, []byte(`{"name":"x"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if data, ver, err := readPackageVersion(noVer); err != nil || ver != "" || len(data) == 0 {
		t.Fatalf("empty version data=%q ver=%q err=%v", data, ver, err)
	}
}

func TestPickFreePortListenError(t *testing.T) {
	prev := e2eNetListen
	defer func() { e2eNetListen = prev }()
	e2eNetListen = func(string, string) (net.Listener, error) {
		return nil, errors.New("listen denied")
	}
	if _, err := pickFreePort(); err == nil || !strings.Contains(err.Error(), "listen :0") {
		t.Fatalf("err=%v", err)
	}
}

func TestReadLogTailStatAndSeekErrors(t *testing.T) {
	logFile := filepath.Join(t.TempDir(), "server.log")
	if err := os.WriteFile(logFile, []byte("hello\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	prevOpen, prevStat, prevSeek := e2eOsOpen, e2eFileStat, e2eFileSeek
	defer func() {
		e2eOsOpen, e2eFileStat, e2eFileSeek = prevOpen, prevStat, prevSeek
	}()

	e2eFileStat = func(*os.File) (os.FileInfo, error) { return nil, errors.New("stat fail") }
	if got := readLogTail(logFile, 8); got != "" {
		t.Fatalf("stat fail got %q", got)
	}
	e2eFileStat = prevStat

	e2eFileSeek = func(*os.File, int64, int) (int64, error) { return 0, errors.New("seek fail") }
	if got := readLogTail(logFile, 8); got != "" {
		t.Fatalf("seek fail got %q", got)
	}
}

func TestWaitForHTTP200Canceled(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := waitForHTTP200(ctx, srv.URL, time.Minute)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
}

func TestStartServerEmptyBinarySuccess(t *testing.T) {
	workDir := t.TempDir()
	logPath := filepath.Join(workDir, "server.log")
	trueBin, err := exec.LookPath("true")
	if err != nil {
		trueBin = "/usr/bin/true"
		if _, statErr := os.Stat(trueBin); statErr != nil {
			t.Skip("true binary unavailable")
		}
	}

	prev := e2eOsArgs0
	defer func() { e2eOsArgs0 = prev }()
	e2eOsArgs0 = func() string { return trueBin }

	cmd, err := startServer(workDir, filepath.Join(workDir, "config.yaml"), logPath, "")
	if err != nil {
		t.Fatalf("startServer: %v", err)
	}
	stopServer(cmd)
}

func TestNewE2ERuntimeScopeValidateAndNilScope(t *testing.T) {
	configPath := writeTempE2EConfig(t, t.TempDir())

	prevValidate := validateE2ERuntimeOptionsHook
	defer func() { validateE2ERuntimeOptionsHook = prevValidate }()
	validateE2ERuntimeOptionsHook = func(e2eRuntimeOptions) error {
		return errors.New("modulesPath is required")
	}
	if _, _, err := newE2ERuntimeScope(context.Background(), configPath); err == nil || !strings.Contains(err.Error(), "modulesPath is required") {
		t.Fatalf("validate err=%v", err)
	}
	validateE2ERuntimeOptionsHook = prevValidate

	prevNew := e2eScopeNew
	defer func() { e2eScopeNew = prevNew }()
	e2eScopeNew = func(context.Context, scope.FactoryInput, *slog.Logger) scope.Scope { return nil }
	if _, _, err := newE2ERuntimeScope(context.Background(), configPath); err == nil || !strings.Contains(err.Error(), "failed to initialize scope") {
		t.Fatalf("nil scope err=%v", err)
	}
}

func TestE2EOsArgs0Default(t *testing.T) {
	t.Parallel()
	if got := e2eOsArgs0(); strings.TrimSpace(got) == "" {
		t.Fatal("expected non-empty os.Args[0] fallback")
	}
}

func TestRunOneScenarioEarlyErrorGuards(t *testing.T) {
	modulesPath := t.TempDir()
	specsDir := filepath.Join(modulesPath, "auth", "e2e")
	if err := os.MkdirAll(specsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(specsDir, "a.spec.ts"), []byte("import { test } from '@choysum/e2e';\ntest('a', async () => {});\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	t.Run("closure error", func(t *testing.T) {
		err := runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Stderr: io.Discard,
		}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth", Depends: []string{"missing"}, E2E: &packageE2E{Specs: "e2e"}},
		}, "default")
		if err == nil || !strings.Contains(err.Error(), "missing dependency") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("tmp resolve error", func(t *testing.T) {
		err := runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: "/", Stderr: io.Discard,
		}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}},
		}, "default")
		if err == nil || !strings.Contains(err.Error(), "resolve e2e tmp dir") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("create tmp dir error", func(t *testing.T) {
		prev := e2eOsMkdirAll
		defer func() { e2eOsMkdirAll = prev }()
		e2eOsMkdirAll = func(string, os.FileMode) error { return errors.New("mkdir root denied") }
		err := runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Stderr: io.Discard,
		}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}},
		}, "default")
		if err == nil || !strings.Contains(err.Error(), "create tmp dir") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("create run dir error", func(t *testing.T) {
		prev := e2eOsMkdirAll
		defer func() { e2eOsMkdirAll = prev }()
		n := 0
		e2eOsMkdirAll = func(path string, perm os.FileMode) error {
			n++
			if n == 1 {
				return os.MkdirAll(path, perm)
			}
			return errors.New("mkdir run denied")
		}
		err := runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Stderr: io.Discard,
		}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}},
		}, "default")
		if err == nil || !strings.Contains(err.Error(), "create run dir") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("pickFreePort error", func(t *testing.T) {
		prevListen := e2eNetListen
		defer func() { e2eNetListen = prevListen }()
		e2eNetListen = func(string, string) (net.Listener, error) { return nil, errors.New("no ports") }
		err := runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Port: 0, Stderr: io.Discard,
		}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}},
		}, "default")
		if err == nil || !strings.Contains(err.Error(), "listen :0") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("runtime log level error", func(t *testing.T) {
		err := runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Port: 1,
			RuntimeLogLevel: "trace", Stderr: io.Discard,
		}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}},
		}, "default")
		if err == nil || !strings.Contains(err.Error(), "invalid runtime log level") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("dist jwt choysum mkdir and link errors", func(t *testing.T) {
		prevMkdir := e2eOsMkdirAll
		prevLink := linkCLITestingPkgCacheHook
		defer func() {
			e2eOsMkdirAll = prevMkdir
			linkCLITestingPkgCacheHook = prevLink
		}()

		failSubstr := func(sub string) {
			e2eOsMkdirAll = func(path string, perm os.FileMode) error {
				if strings.Contains(path, sub) {
					return errors.New("mkdir " + sub)
				}
				return os.MkdirAll(path, perm)
			}
		}

		failSubstr(string(filepath.Separator) + "dist")
		err := runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Port: 1, Stderr: io.Discard,
		}, map[string]*sourceModulePackage{"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}}}, "default")
		if err == nil || !strings.Contains(err.Error(), "create dist dir") {
			t.Fatalf("dist err=%v", err)
		}

		failSubstr("jwtkeys")
		err = runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Port: 1, Stderr: io.Discard,
		}, map[string]*sourceModulePackage{"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}}}, "default")
		if err == nil || !strings.Contains(err.Error(), "create jwt keys dir") {
			t.Fatalf("jwt err=%v", err)
		}

		failSubstr(".choysum")
		err = runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Port: 1, Stderr: io.Discard,
		}, map[string]*sourceModulePackage{"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}}}, "default")
		if err == nil || !strings.Contains(err.Error(), "create default choysum path") {
			t.Fatalf("choysum err=%v", err)
		}

		e2eOsMkdirAll = os.MkdirAll
		linkCLITestingPkgCacheHook = func(string, string) error { return errors.New("link boom") }
		err = runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Port: 1, Stderr: io.Discard,
		}, map[string]*sourceModulePackage{"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}}}, "default")
		if err == nil || !strings.Contains(err.Error(), "link e2e pkg cache") {
			t.Fatalf("link err=%v", err)
		}
	})

	t.Run("write config error", func(t *testing.T) {
		prev := e2eOsWriteFile
		defer func() { e2eOsWriteFile = prev }()
		e2eOsWriteFile = func(string, []byte, os.FileMode) error { return errors.New("write denied") }
		err := runOneScenario(context.Background(), RunOptions{
			Module: "auth", ModulesPath: modulesPath, WorkDir: t.TempDir(), TmpPath: t.TempDir(), Port: 1, Stderr: io.Discard,
		}, map[string]*sourceModulePackage{"auth": {DirName: "auth", E2E: &packageE2E{Specs: "e2e"}}}, "default")
		if err == nil || !strings.Contains(err.Error(), "write config") {
			t.Fatalf("err=%v", err)
		}
	})
}

func TestApplyScenarioFixturesGuards(t *testing.T) {
	modulesPath := t.TempDir()
	configPath := writeTempE2EConfig(t, modulesPath)

	t.Run("stderr nil defaults", func(t *testing.T) {
		loaded := []string{}
		err := applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth"},
		}, "missing", "auth", false, nil, &loaded)
		if err != nil {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("ensure initdata error", func(t *testing.T) {
		prevExec := newE2ECompilerExecutorHook
		prevEnsure := ensureInitdataRuntimeHook
		defer func() {
			newE2ECompilerExecutorHook = prevExec
			ensureInitdataRuntimeHook = prevEnsure
		}()
		newE2ECompilerExecutorHook = func(scope.Scope, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
			return &stubE2ERuntimeExecutor{}, nil
		}
		ensureInitdataRuntimeHook = func(jsexecutor.ScriptExecutor, scope.Scope, *module.BuildResult) error {
			return errors.New("ensure boom")
		}
		loaded := []string{}
		err := applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth"},
		}, "default", "auth", false, io.Discard, &loaded)
		if err == nil || !strings.Contains(err.Error(), "prepare fixture ORM runtime") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("resolve fixtures error", func(t *testing.T) {
		prevExec := newE2ECompilerExecutorHook
		prevCaller := installModeORMCallerHook
		defer func() {
			newE2ECompilerExecutorHook = prevExec
			installModeORMCallerHook = prevCaller
		}()
		newE2ECompilerExecutorHook = func(scope.Scope, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
			return &stubE2ERuntimeExecutor{}, nil
		}
		installModeORMCallerHook = func(jsexecutor.ScriptExecutor) importcaller.Caller {
			return stubImportCaller{}
		}
		loaded := []string{}
		err := applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth", E2E: &packageE2E{Scenarios: map[string]packageScene{
				"a": {Extends: "b"},
				"b": {Extends: "a"},
			}}},
		}, "a", "auth", false, io.Discard, &loaded)
		if err == nil || !strings.Contains(err.Error(), "resolve fixtures") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("verbose empty fixtures on dependency", func(t *testing.T) {
		prevExec := newE2ECompilerExecutorHook
		prevCaller := installModeORMCallerHook
		defer func() {
			newE2ECompilerExecutorHook = prevExec
			installModeORMCallerHook = prevCaller
		}()
		newE2ECompilerExecutorHook = func(scope.Scope, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
			return &stubE2ERuntimeExecutor{}, nil
		}
		installModeORMCallerHook = func(jsexecutor.ScriptExecutor) importcaller.Caller {
			return stubImportCaller{}
		}
		var stderr strings.Builder
		loaded := []string{}
		err := applyScenarioFixtures(context.Background(), configPath, []string{"base"}, map[string]*sourceModulePackage{
			"base": {DirName: "base", E2E: &packageE2E{Scenarios: map[string]packageScene{
				"empty": {Fixtures: []string{}},
			}}},
		}, "empty", "auth", true, &stderr, &loaded)
		if err != nil {
			t.Fatalf("err=%v", err)
		}
		if !strings.Contains(stderr.String(), "defined but has no fixtures (skipped)") {
			t.Fatalf("stderr=%q", stderr.String())
		}
	})

	t.Run("successful fixture load append", func(t *testing.T) {
		prevScope := newE2ERuntimeScopeHook
		prevExec := newE2ECompilerExecutorHook
		prevCaller := installModeORMCallerHook
		prevEnsure := ensureInitdataRuntimeHook
		defer func() {
			newE2ERuntimeScopeHook = prevScope
			newE2ECompilerExecutorHook = prevExec
			installModeORMCallerHook = prevCaller
			ensureInitdataRuntimeHook = prevEnsure
		}()

		newE2ERuntimeScopeHook = func(ctx context.Context, configPath string) (scope.Scope, e2eRuntimeOptions, error) {
			return &noopRequiredE2EScope{}, e2eRuntimeOptions{modulesPath: modulesPath}, nil
		}
		newE2ECompilerExecutorHook = func(scope.Scope, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
			return &stubE2ERuntimeExecutor{}, nil
		}
		installModeORMCallerHook = func(jsexecutor.ScriptExecutor) importcaller.Caller { return stubImportCaller{} }
		ensureInitdataRuntimeHook = func(jsexecutor.ScriptExecutor, scope.Scope, *module.BuildResult) error { return nil }

		loaded := []string{}
		err := applyScenarioFixtures(context.Background(), configPath, []string{"auth"}, map[string]*sourceModulePackage{
			"auth": {DirName: "auth", E2E: &packageE2E{Scenarios: map[string]packageScene{
				"default": {Fixtures: []string{"fixtures/smoke.json"}},
			}}},
		}, "default", "auth", false, io.Discard, &loaded)
		if err != nil {
			t.Fatalf("err=%v", err)
		}
		if len(loaded) != 1 || loaded[0] != filepath.Join("auth", "fixtures/smoke.json") {
			t.Fatalf("loaded=%v", loaded)
		}
	})
}

func TestSeedModuleIndexSkipBranches(t *testing.T) {
	modulesPath := t.TempDir()
	configPath := writeTempE2EConfig(t, modulesPath)
	if err := os.MkdirAll(filepath.Join(modulesPath, "auth"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, "auth", "package.json"), []byte(`{"name":"x","version":"1.0.0"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	badJSON := filepath.Join(modulesPath, "broken")
	if err := os.MkdirAll(badJSON, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(badJSON, "package.json"), []byte(`{`), 0o644); err != nil {
		t.Fatal(err)
	}

	migrateE2ESourceSnapshotTable(t, configPath)
	err := seedModuleIndexForE2E(context.Background(), configPath, map[string]*sourceModulePackage{
		"nil-pkg":   nil,
		"empty-dir": {DirName: ""},
		"tmp":       {DirName: "tmp"},
		"ghost":     {DirName: "ghost"},
		"broken":    {DirName: "broken"},
		"auth":      {DirName: "auth"},
	})
	if err != nil {
		t.Fatalf("seed: %v", err)
	}
}

type stubImportCaller struct{}

func (stubImportCaller) Call(context.Context, importcaller.CallRequest) (any, error) {
	return nil, nil
}

type noopRequiredE2EScope struct{}

func (s *noopRequiredE2EScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *noopRequiredE2EScope) Transactor() scope.Transactor         { return noopRequiredE2ETransactor{} }
func (s *noopRequiredE2EScope) Session() *scope.Session              { return nil }
func (s *noopRequiredE2EScope) WithContext(ctx context.Context) scope.Scope {
	return s
}
func (s *noopRequiredE2EScope) Context() context.Context { return context.Background() }
func (s *noopRequiredE2EScope) Logger() *slog.Logger     { return slog.Default() }

type noopRequiredE2ETransactor struct{}

func (noopRequiredE2ETransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	return nil
}
func (noopRequiredE2ETransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return nil
}
func (noopRequiredE2ETransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrRequiresNewUnsupported
}
func (noopRequiredE2ETransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrNestedUnsupported
}
