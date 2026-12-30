// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package e2e

import (
	"bufio"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/internal/config/snapshot"
	_ "github.com/choysum-dev/choysum/internal/defaultengine"
	_ "github.com/choysum-dev/choysum/internal/defaultjsexecutor"
	_ "github.com/choysum-dev/choysum/internal/defaultscope"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	_ "github.com/choysum-dev/choysum/internal/import/runner"
	"github.com/choysum-dev/choysum/internal/logger"
	"github.com/choysum-dev/choysum/internal/module/lifecycle"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/e2e/cdp"
	testsemantics "github.com/choysum-dev/choysum/internal/testing/semantics"
	testingpathing "github.com/choysum-dev/choysum/internal/testing/tmpdir"
	"github.com/choysum-dev/choysum/pkg/config"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
	"gorm.io/datatypes"
	"gorm.io/gorm/clause"
)

type RunOptions struct {
	ModulesPath string
	TmpPath     string
	// ChoysumBinaryPath, when set, is used to start `choysum run`.
	// When empty, the runner will default to os.Args[0] (works when invoked from the choysum CLI binary).
	ChoysumBinaryPath string

	Module    string
	Scenarios []string
	WithDemo  bool
	Keep      bool
	Timeout   time.Duration

	StartupTimeout  time.Duration
	Port            int
	Verbose         bool
	RuntimeLogLevel string

	// SpecFilterArgs filters discovered *.spec.ts/js by path/name (non-flag args).
	// Flag-looking args (leading '-') are ignored by the host runner.
	SpecFilterArgs []string
	WorkDir        string

	Stdout io.Writer
	Stderr io.Writer
}

type runtimeInfo struct {
	PID        int      `json:"pid"`
	Port       int      `json:"port"`
	BaseURL    string   `json:"baseURL"`
	ConfigPath string   `json:"configPath"`
	DBPath     string   `json:"dbPath"`
	RunDir     string   `json:"runDir,omitempty"`
	Module     string   `json:"module"`
	Scenario   string   `json:"scenario"`
	SpecsDir   string   `json:"specsDir"`
	Fixtures   []string `json:"fixtures,omitempty"`
	CI         bool     `json:"ci,omitempty"`
}

var scenarioNameRE = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,63}$`)

var (
	installForE2EHook          = installForE2E
	applyScenarioFixturesHook  = applyScenarioFixtures
	seedModuleIndexHook        = seedModuleIndexForE2E
	newE2ERuntimeScopeHook     = newE2ERuntimeScope
	newE2ECompilerExecutorHook = jsexecutor.NewCompilerExecutor
	installModeORMCallerHook   = lifecycle.InstallModeORMCaller
	ensureInitdataRuntimeHook  = lifecycle.EnsureInitdataRuntime
	linkCLITestingPkgCacheHook = testingpathing.LinkCLITestingPkgCache
	startServerHook            = startServer
	stopServerHook             = stopServer
	waitForHTTP200Hook         = waitForHTTP200
	runE2EHostHook             = runE2EHost
	runOneScenarioHook         = runOneScenario

	e2eNetListen = net.Listen
	e2eOsOpen    = os.Open
	e2eOsArgs0   = func() string { return os.Args[0] }
	e2eFileStat  = func(f *os.File) (os.FileInfo, error) { return f.Stat() }
	e2eFileSeek  = func(f *os.File, offset int64, whence int) (int64, error) { return f.Seek(offset, whence) }

	validateE2ERuntimeOptionsHook = func(o e2eRuntimeOptions) error { return o.Validate() }
	e2eScopeNew                   = scope.NewScope
)

type e2eRuntimeOptions struct {
	modulesPath string
}

const e2EConfigEnvPrefix = "CHOYSUM_E2E_CONFIG"

func writeE2EProgress(w io.Writer, format string, args ...any) {
	if w == nil {
		return
	}
	_, _ = fmt.Fprintf(w, format, args...)
}

func writeE2ECanceledStage(w io.Writer, stage string, module string, scenario string, err error) {
	if w == nil || err == nil {
		return
	}
	module = strings.TrimSpace(module)
	if module == "" {
		module = "unknown"
	}
	scenario = strings.TrimSpace(scenario)
	if scenario == "" {
		_, _ = fmt.Fprintf(w, "[choysum test e2e] canceled stage=%s module=%s: %v\n", stage, module, err)
		return
	}
	_, _ = fmt.Fprintf(w, "[choysum test e2e] canceled stage=%s module=%s scenario=%s: %v\n", stage, module, scenario, err)
}

func cloneStringSlice(values []string) []string {
	if len(values) == 0 {
		return nil
	}
	out := make([]string, len(values))
	copy(out, values)
	return out
}

func newE2ERuntimeOptions(pathOpts scope.PathsRuntimeOptions, hasPathOpts bool) e2eRuntimeOptions {
	if !hasPathOpts {
		return e2eRuntimeOptions{}
	}
	return e2eRuntimeOptions{modulesPath: pathOpts.ModulesPath}
}

func (o e2eRuntimeOptions) Validate() error {
	if strings.TrimSpace(o.modulesPath) == "" {
		return xfmt.Errorf("e2e runtime options: modulesPath is required")
	}
	return nil
}

func newE2ERuntimeScope(ctx context.Context, configPath string) (scope.Scope, e2eRuntimeOptions, error) {
	cfg, err := config.LoadWithProvider(nil, configPath, config.WithEnvPrefix(e2EConfigEnvPrefix))
	if err != nil {
		return nil, e2eRuntimeOptions{}, err
	}
	cfgSnapshot := snapshot.New(cfg)

	runtimeInput := newRuntimeScopeInput(cfgSnapshot, e2eRuntimeOptions{})
	pathOpts, hasPathOpts := scope.PathsRuntimeOptionsFromInput(runtimeInput)
	runtimeOptions := newE2ERuntimeOptions(pathOpts, hasPathOpts)
	if err := validateE2ERuntimeOptionsHook(runtimeOptions); err != nil {
		return nil, e2eRuntimeOptions{}, err
	}

	l := logger.NewLogger(cfg.Log)
	runtimeScope := e2eScopeNew(ctx, newRuntimeScopeInput(cfgSnapshot, runtimeOptions), l)
	if runtimeScope == nil {
		return nil, e2eRuntimeOptions{}, xfmt.Errorf("failed to initialize scope")
	}

	return runtimeScope, runtimeOptions, nil
}

func filteredE2EEnv(baseEnv []string) []string {
	if len(baseEnv) == 0 {
		return nil
	}
	filtered := make([]string, 0, len(baseEnv))
	for _, entry := range baseEnv {
		key, _, found := strings.Cut(entry, "=")
		if !found {
			filtered = append(filtered, entry)
			continue
		}
		if strings.HasPrefix(key, "CHOYSUM_") && !strings.HasPrefix(key, "CHOYSUM_E2E_") {
			continue
		}
		filtered = append(filtered, entry)
	}
	return filtered
}

func RunModule(ctx context.Context, opts RunOptions) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if opts.Stdout == nil {
		opts.Stdout = os.Stdout
	}
	if opts.Stderr == nil {
		opts.Stderr = os.Stderr
	}
	if err := ctx.Err(); err != nil {
		if errors.Is(err, context.Canceled) {
			writeE2ECanceledStage(opts.Stderr, "entry", opts.Module, "", err)
		}
		return err
	}
	if strings.TrimSpace(testingpathing.TestingRunIDFromContext(ctx)) == "" {
		ctx = testingpathing.ContextWithTestingRunID(ctx, testingpathing.NewTestingRunID())
	}
	if strings.TrimSpace(opts.Module) == "" {
		return xfmt.Errorf("module is required")
	}
	if strings.TrimSpace(opts.ModulesPath) == "" {
		return xfmt.Errorf("modules_path is required")
	}
	if opts.WorkDir == "" {
		wd, _ := os.Getwd()
		opts.WorkDir = wd
	}
	if opts.StartupTimeout <= 0 {
		opts.StartupTimeout = 3 * time.Minute
	}

	packages, err := discoverSourcePackages(opts.ModulesPath)
	if err != nil {
		return err
	}
	targetPackage, ok := packages[opts.Module]
	if !ok {
		return xfmt.Errorf("%s", testsemantics.UnknownModuleMessage(opts.Module, opts.ModulesPath))
	}
	if targetPackage.E2E == nil || strings.TrimSpace(targetPackage.E2E.Specs) == "" {
		return xfmt.Errorf("%s", testsemantics.ModuleNoE2ESpecsMessage(opts.Module))
	}
	specsDir, err := resolveE2ESpecsDir(opts.ModulesPath, opts.Module, targetPackage)
	if err != nil {
		return err
	}
	allSpecFiles, err := discoverE2ESpecFiles(specsDir)
	if err != nil && !os.IsNotExist(err) {
		return err
	}

	scenarioList := opts.Scenarios
	if len(scenarioList) == 0 {
		scenarioList = []string{"default"}
	}
	for _, s := range scenarioList {
		if strings.TrimSpace(s) == "" {
			return xfmt.Errorf("scenario name cannot be empty")
		}
		if !scenarioNameRE.MatchString(s) {
			return xfmt.Errorf("invalid scenario %q (must match %s)", s, scenarioNameRE.String())
		}
	}

	if len(allSpecFiles) == 0 {
		return xfmt.Errorf("no e2e specs found under %s", specsDir)
	}
	// Gate the whole specs dir before SpecFilterArgs, so filtering one file
	// cannot hide illegal imports in sibling specs.
	if err := CheckIllegalE2EMarks(allSpecFiles); err != nil {
		return err
	}

	var ignoredFlags []string
	allSpecFiles, ignoredFlags = filterE2ESpecsByArgs(allSpecFiles, opts.SpecFilterArgs)
	if len(ignoredFlags) > 0 {
		writeE2EProgress(opts.Stderr, "# e2e: ignoring flag-looking args %v (use CHOYSUM_E2E_HEADED=1 for headed Chromium)\n", ignoredFlags)
	}
	if len(allSpecFiles) == 0 {
		return xfmt.Errorf("no e2e specs found matching filter under %s", specsDir)
	}

	if _, err := cdp.ResolveChromiumPathForE2E(); err != nil {
		return err
	}

	for _, scenario := range scenarioList {
		if opts.Timeout > 0 {
			perRunCtx, cancel := context.WithTimeout(ctx, opts.Timeout)
			err := runOneScenarioHook(perRunCtx, opts, packages, scenario)
			cancel()
			if err != nil {
				if errors.Is(err, context.Canceled) {
					writeE2ECanceledStage(opts.Stderr, "scenario", opts.Module, scenario, err)
				}
				return err
			}
			continue
		}
		if err := runOneScenarioHook(ctx, opts, packages, scenario); err != nil {
			if errors.Is(err, context.Canceled) {
				writeE2ECanceledStage(opts.Stderr, "scenario", opts.Module, scenario, err)
			}
			return err
		}
	}
	return nil
}

// ResolveE2EModules returns module directory names that are runnable by `choysum test e2e`,
// i.e. modules that have a package.json with a non-empty choysum.e2e.specs.
func ResolveE2EModules(modulesPath string) ([]string, error) {
	if strings.TrimSpace(modulesPath) == "" {
		return nil, xfmt.Errorf("modules_path is required")
	}
	packages, err := discoverSourcePackages(modulesPath)
	if err != nil {
		return nil, err
	}
	mods := make([]string, 0)
	for name, p := range packages {
		if p == nil || p.E2E == nil || strings.TrimSpace(p.E2E.Specs) == "" {
			continue
		}
		mods = append(mods, name)
	}
	sort.Strings(mods)
	return mods, nil
}

func runOneScenario(ctx context.Context, opts RunOptions, packages map[string]*sourceModulePackage, scenario string) error {
	prepareStarted := time.Now()
	writeE2EProgress(opts.Stderr, "# prepare runtime %s\n", opts.Module)

	targetPackage := packages[opts.Module]
	hostModules := e2eHostModules(targetPackage)
	closure, err := e2eRuntimeClosure(opts.Module, hostModules, packages)
	if err != nil {
		return err
	}
	specsDir, err := resolveE2ESpecsDir(opts.ModulesPath, opts.Module, targetPackage)
	if err != nil {
		return err
	}

	workspaceTmpDir, err := testingpathing.ResolveTestingTmpDirFromContext(ctx, opts.WorkDir, opts.TmpPath, "e2e")
	if err != nil {
		return xfmt.Errorf("resolve e2e tmp dir: %w", err)
	}
	rootTmp := workspaceTmpDir
	if err := e2eOsMkdirAll(rootTmp, 0o755); err != nil {
		return xfmt.Errorf("create tmp dir: %w", err)
	}
	runID := randHex(3)
	runDir := filepath.Join(rootTmp, opts.Module, scenario+"-"+runID)
	if err := e2eOsMkdirAll(runDir, 0o755); err != nil {
		return xfmt.Errorf("create run dir: %w", err)
	}
	cleanup := func() {
		if opts.Keep {
			return
		}
		_ = os.RemoveAll(runDir)
	}
	defer cleanup()

	port := opts.Port
	if port == 0 {
		port, err = pickFreePort()
		if err != nil {
			return err
		}
	}

	resolvedRuntimeLogLevel, err := resolveRuntimeLogLevel(opts.RuntimeLogLevel, opts.Verbose)
	if err != nil {
		return err
	}

	logPath := filepath.Join(runDir, "server.log")
	runtimePath := filepath.Join(runDir, "runtime.json")
	configPath := filepath.Join(runDir, "config.yaml")
	dbPath := filepath.Join(runDir, "db.sqlite")
	distDir := filepath.Join(runDir, "dist")
	defaultChoysumPath := filepath.Join(runDir, ".choysum")

	jwtKeysDir := filepath.Join(runDir, "jwtkeys")
	privateKeyPath := filepath.Join(jwtKeysDir, "private.pem")
	publicKeyPath := filepath.Join(jwtKeysDir, "public.pem")
	if err := e2eOsMkdirAll(distDir, 0o755); err != nil {
		return xfmt.Errorf("create dist dir: %w", err)
	}
	if err := e2eOsMkdirAll(jwtKeysDir, 0o755); err != nil {
		return xfmt.Errorf("create jwt keys dir: %w", err)
	}
	if err := e2eOsMkdirAll(defaultChoysumPath, 0o755); err != nil {
		return xfmt.Errorf("create default choysum path: %w", err)
	}
	if err := linkCLITestingPkgCacheHook(defaultChoysumPath, testingpathing.EffectiveCLITestTmpRoot(ctx, opts.TmpPath)); err != nil {
		return xfmt.Errorf("link e2e pkg cache: %w", err)
	}

	sqliteDSN := fmt.Sprintf("file:%s?mode=rwc&_fk=1&_busy_timeout=60000&_journal_mode=WAL", dbPath)

	authInClosure := false
	for _, mod := range closure {
		if strings.TrimSpace(mod) == "auth" {
			authInClosure = true
			break
		}
	}
	internalKey := randHex(16)
	authBlock := fmt.Sprintf("auth:\n  enabled: true\n  jwt:\n    revokeStore: \"database\"\n    privateKeyFile: %q\n    publicKeyFile: %q\n  internalKey: %q\n", privateKeyPath, publicKeyPath, internalKey)
	if !authInClosure {
		authBlock = fmt.Sprintf("auth:\n  enabled: false\n  grpcAuthentication: false\n  grpcMethodAccess: false\n  grpcRecordRule: false\n  grpcCompanyFilter: false\n  grpcFieldRule: false\n  jwt:\n    revokeStore: \"database\"\n    privateKeyFile: %q\n    publicKeyFile: %q\n", privateKeyPath, publicKeyPath)
	}

	scenarioBackendEnv := map[string]string{}
	// Apply dependency modules first, then the target last so its backendEnv always wins.
	backendEnvModules := make([]string, 0, len(closure))
	for _, modName := range closure {
		if modName != opts.Module {
			backendEnvModules = append(backendEnvModules, modName)
		}
	}
	backendEnvModules = append(backendEnvModules, opts.Module)
	for _, modName := range backendEnvModules {
		modEnv, err := resolveScenarioBackendEnv(packages[modName], scenario)
		if err != nil {
			return xfmt.Errorf("resolve backendEnv: module=%s scenario=%s: %w", modName, scenario, err)
		}
		for k, v := range modEnv {
			scenarioBackendEnv[k] = v
		}
	}
	extraBackendEnv := formatBackendEnvYAML(scenarioBackendEnv)

	configYAML := fmt.Sprintf(`# Auto-generated by choysum test e2e
default_choysum_path: %q
modules_path: %q
dist_path: %q

log:
  level: %q

db:
  dialect: "sqlite"
  dsn: %q

%s
backendEnv:
	CHOYSUM_E2E_SKIP_RELOAD: "true"
	CHOYSUM_E2E_SKIP_INDEX_STALE_SYNC: "true"
%s
task:
	dispatch:
		max_concurrency: 1
		fetch_batch_size: 1
		poll_interval_ms: 1000
server:
  bindAddress: "127.0.0.1"
  port: %d
  hotReload: false

compile:
  production: true
  minify: false
  treeShaking: true
  sourcemap: false
	`, defaultChoysumPath, opts.ModulesPath, distDir, resolvedRuntimeLogLevel, sqliteDSN, authBlock, extraBackendEnv, port)
	configYAML = strings.ReplaceAll(configYAML, "\t", "  ")

	if err := e2eOsWriteFile(configPath, []byte(configYAML), 0o644); err != nil {
		return xfmt.Errorf("write config: %w", err)
	}

	// Install the target depends closure, then each e2e hostModules root (planner
	// expands each root's product depends). Host installs never pass WithDemo.
	if err := installForE2EHook(ctx, configPath, opts.Module, opts.WithDemo); err != nil {
		return err
	}
	for _, host := range hostModules {
		if host == opts.Module {
			continue
		}
		if err := installForE2EHook(ctx, configPath, host, false); err != nil {
			return err
		}
	}
	// Apply fixtures for modules in the runtime closure (depends ∪ hostModules).
	uniqueFixtures := uniqueScenarioFixtureModules(closure)
	loadedFixtures := []string{}
	if err := applyScenarioFixturesHook(ctx, configPath, uniqueFixtures, packages, scenario, opts.Module, opts.Verbose, opts.Stderr, &loadedFixtures); err != nil {
		return err
	}
	if err := seedModuleIndexHook(ctx, configPath, packages); err != nil {
		return err
	}

	// Start server.
	serverCmd, err := startServerHook(opts.WorkDir, configPath, logPath, opts.ChoysumBinaryPath)
	if err != nil {
		return err
	}
	defer stopServerHook(serverCmd)

	baseURL := fmt.Sprintf("http://127.0.0.1:%d", port)
	writeRuntime(runtimePath, runtimeInfo{
		PID: serverCmd.Process.Pid, Port: port, BaseURL: baseURL, ConfigPath: configPath, DBPath: dbPath,
		RunDir: runDir, Module: opts.Module, Scenario: scenario, SpecsDir: specsDir, Fixtures: loadedFixtures,
		CI: cdp.EnvFlagEnabled("CI") || cdp.EnvFlagEnabled("GITHUB_ACTIONS"),
	})

	if err := waitForHTTP200Hook(ctx, baseURL+"/readyz", opts.StartupTimeout); err != nil {
		return includeLogTail(err, logPath)
	}
	writeE2EProgress(opts.Stderr, "# prepare runtime %s ok (%s)\n", opts.Module, time.Since(prepareStarted).Round(100*time.Millisecond))

	allSpecFiles, err := discoverE2ESpecFiles(specsDir)
	if err != nil {
		return xfmt.Errorf("discover e2e specs: %w", err)
	}
	var ignoredFlags []string
	allSpecFiles, ignoredFlags = filterE2ESpecsByArgs(allSpecFiles, opts.SpecFilterArgs)
	if len(allSpecFiles) == 0 {
		if len(opts.SpecFilterArgs) > 0 {
			return xfmt.Errorf("no e2e specs found matching filter under %s", specsDir)
		}
		return xfmt.Errorf("no e2e specs found under %s", specsDir)
	}
	if len(ignoredFlags) > 0 {
		writeE2EProgress(opts.Stderr, "# e2e: ignoring flag-looking args %v (use CHOYSUM_E2E_HEADED=1 for headed Chromium)\n", ignoredFlags)
	}
	writeE2EProgress(opts.Stderr, "# e2e-qjs %s (%d specs)\n", opts.Module, len(allSpecFiles))
	if err := runE2EHostHook(ctx, opts, specsDir, baseURL, runtimePath, allSpecFiles); err != nil {
		return err
	}

	if opts.Keep {
		fmt.Fprintf(opts.Stderr, "[choysum test e2e] kept run dir: %s\n", runDir)
	}
	return nil
}

func installForE2E(ctx context.Context, configPath string, moduleName string, withDemo bool) error {
	runtimeScope, _, err := newE2ERuntimeScope(ctx, configPath)
	if err != nil {
		return xfmt.Errorf("load temp config: %w", err)
	}

	// Compiler executor for lifecycle install (builders + Ensure/LoadAppend + in-process __rpc__/ORM).
	compilerExecutor, err := newE2ECompilerExecutorHook(runtimeScope)
	if err != nil {
		return xfmt.Errorf("create compiler executor: %w", err)
	}
	if err := compilerExecutor.Start(); err != nil {
		return xfmt.Errorf("start compiler executor: %w", err)
	}
	defer compilerExecutor.Stop()

	moduleLifecycle := lifecycle.NewService(runtimeScope, compilerExecutor)
	return moduleLifecycle.Install(ctx, lifecycle.InstallRequest{Name: strings.TrimSpace(moduleName), WithDemo: withDemo})
}

func applyScenarioFixtures(
	ctx context.Context,
	configPath string,
	closure []string,
	packages map[string]*sourceModulePackage,
	scenario string,
	targetModule string,
	verbose bool,
	stderr io.Writer,
	loadedFixtures *[]string,
) error {
	runtimeScope, runtimeOptions, err := newE2ERuntimeScopeHook(ctx, configPath)
	if err != nil {
		return xfmt.Errorf("load temp config: %w", err)
	}
	if stderr == nil {
		stderr = os.Stderr
	}

	// Compiler executor + install_mode so fixtures persist through TS ORM (install parity).
	compilerExecutor, err := newE2ECompilerExecutorHook(runtimeScope)
	if err != nil {
		return xfmt.Errorf("create fixture compiler executor: %w", err)
	}
	if err := compilerExecutor.Start(); err != nil {
		return xfmt.Errorf("start fixture compiler executor: %w", err)
	}
	defer compilerExecutor.Stop()
	if err := ensureInitdataRuntimeHook(compilerExecutor, runtimeScope, nil); err != nil {
		return xfmt.Errorf("prepare fixture ORM runtime: %w", err)
	}
	ormCaller := installModeORMCallerHook(compilerExecutor)
	if ormCaller == nil {
		return xfmt.Errorf("fixture ORM caller is nil")
	}

	for _, modName := range closure {
		sm := packages[modName]
		paths, defined, err := resolveScenarioFixtures(sm, scenario)
		if err != nil {
			return xfmt.Errorf("resolve fixtures: module=%s scenario=%s: %w", modName, scenario, err)
		}
		if !defined {
			// Scenario not defined for this module: allowed (skip fixtures).
			// Per docs (6.2), we should make this visible for the target module.
			if modName == targetModule {
				fmt.Fprintf(stderr, "[choysum test e2e] no fixtures loaded for module=%s scenario=%s (scenario not defined)\n", modName, scenario)
			} else if verbose {
				// Keep dependency-module noise behind --verbose.
				fmt.Fprintf(stderr, "[choysum test e2e] module=%s scenario=%s not defined (fixtures skipped)\n", modName, scenario)
			}
			continue
		}
		if len(paths) == 0 {
			// Scenario defined but empty: allowed.
			if modName == targetModule {
				fmt.Fprintf(stderr, "[choysum test e2e] module=%s scenario=%s defined but has no fixtures\n", modName, scenario)
			} else if verbose {
				fmt.Fprintf(stderr, "[choysum test e2e] module=%s scenario=%s defined but has no fixtures (skipped)\n", modName, scenario)
			}
			continue
		}
		application := fixtureApplication(runtimeScope, modName)
		// Apply in its own transaction to reduce lock contention.
		if err := runtimeScope.Transactor().Required(ctx, func(txScope scope.Scope, _ scope.Transaction) error {
			spec := importpkg.Spec{
				Profile:     importpkg.ProfileInitdata,
				Caller:      importpkg.CallerE2E,
				Policy:      importpkg.PolicyAtomic,
				Module:      modName,
				Application: application,
				Source: importpkg.Source{
					Format: "json",
					Path:   filepath.Join(runtimeOptions.modulesPath, sm.DirName),
				},
				Options: importpkg.Options{InitdataFiles: paths},
			}
			// Prefer the TX scope context so PolicyAtomic sees the same txn as ORM writes.
			baseCtx := ctx
			if txScope != nil && txScope.Context() != nil {
				baseCtx = txScope.Context()
			}
			runCtx := importcaller.ContextWithCaller(baseCtx, ormCaller)
			_, err := importpkg.Run(runCtx, txScope, spec)
			return err
		}); err != nil {
			return err
		}
		for _, p := range paths {
			*loadedFixtures = append(*loadedFixtures, filepath.Join(sm.DirName, p))
		}
	}
	return nil
}

func fixtureApplication(runtimeScope scope.Scope, moduleName string) string {
	moduleName = strings.TrimSpace(moduleName)
	if moduleName == "" || runtimeScope == nil || runtimeScope.Session() == nil {
		return moduleName
	}
	var row meta.Module
	if err := runtimeScope.Session().Where("name = ?", moduleName).Take(&row).Error; err != nil {
		return moduleName
	}
	if app := strings.TrimSpace(row.ApplicationStr); app != "" {
		return app
	}
	return moduleName
}

func seedModuleIndexForE2E(ctx context.Context, configPath string, packages map[string]*sourceModulePackage) error {
	runtimeScope, runtimeOptions, err := newE2ERuntimeScopeHook(ctx, configPath)
	if err != nil {
		return xfmt.Errorf("load temp config: %w", err)
	}

	return runtimeScope.Transactor().Required(ctx, func(txScope scope.Scope, _ scope.Transaction) error {
		sess := txScope.Session()
		if sess == nil || sess.DB == nil {
			return xfmt.Errorf("missing db session")
		}
		if !sess.DB.Migrator().HasTable(&modmeta.ModuleSourceSnapshot{}) {
			return xfmt.Errorf("meta_module_source_snapshot is missing; catalog bootstrap must create it first")
		}

		now := time.Now()
		for name, sm := range packages {
			if sm == nil || strings.TrimSpace(sm.DirName) == "" {
				continue
			}
			if shouldSkipModuleDir(name) {
				continue
			}
			packageJSONPath := filepath.Join(runtimeOptions.modulesPath, sm.DirName, "package.json")
			info, err := os.Stat(packageJSONPath)
			if err != nil {
				continue
			}
			data, version, err := readPackageVersion(packageJSONPath)
			if err != nil {
				continue
			}
			revision := fmt.Sprintf("%d:%d", info.ModTime().UnixNano(), info.Size())
			localPath := filepath.Join(runtimeOptions.modulesPath, sm.DirName)

			rec := modmeta.ModuleSourceSnapshot{
				ModuleName:      name,
				SourceType:      "local",
				SourceRef:       "local",
				Available:       true,
				Version:         sql.NullString{String: version, Valid: version != ""},
				ManifestJson:    datatypes.JSON(data),
				LocalPath:       sql.NullString{String: localPath, Valid: localPath != ""},
				LastSyncAt:      &now,
				LastBatchSyncAt: &now,
				SyncRevision:    sql.NullString{String: revision, Valid: revision != ""},
			}

			if err := sess.DB.Clauses(clause.OnConflict{
				Columns: []clause.Column{{Name: "module_name"}, {Name: "source_type"}, {Name: "source_ref"}},
				DoUpdates: clause.AssignmentColumns([]string{
					"available",
					"version",
					"manifest_json",
					"local_path",
					"last_sync_at",
					"last_batch_sync_at",
					"sync_revision",
					"last_error_message",
					"updated_at",
					"deleted_at",
				}),
			}).Create(&rec).Error; err != nil {
				return xfmt.Errorf("upsert module origin: %w", err)
			}
		}
		return nil
	})
}

func shouldSkipModuleDir(name string) bool {
	if name == "" {
		return true
	}
	if strings.HasPrefix(name, ".") {
		return true
	}
	switch name {
	case "tmp", "node_modules", "dist":
		return true
	default:
		return false
	}
}

func readPackageVersion(path string) ([]byte, string, error) {
	data, err := e2eOsReadFile(path)
	if err != nil {
		return nil, "", err
	}
	packageJSON := make(map[string]any)
	if err := json.Unmarshal(data, &packageJSON); err != nil {
		return data, "", err
	}
	version := ""
	if raw, ok := packageJSON["version"]; ok {
		if s, ok := raw.(string); ok {
			version = strings.TrimSpace(s)
		}
	}
	if version == "" {
		return data, "", nil
	}
	if !strings.HasPrefix(version, "v") {
		version = "v" + version
	}
	return data, version, nil
}

func startServer(workDir, configPath, logPath string, choysumBinaryPath string) (*exec.Cmd, error) {
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, xfmt.Errorf("open log file: %w", err)
	}
	bin := strings.TrimSpace(choysumBinaryPath)
	if bin == "" {
		bin = e2eOsArgs0()
	}
	cmd := exec.Command(bin, "--config", configPath, "run")
	cmd.Dir = workDir
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	cmd.Env = append(filteredE2EEnv(os.Environ()), "CHOYSUM_E2E_SKIP_INIT=true")
	setServerProcessAttrs(cmd)
	if err := cmd.Start(); err != nil {
		_ = logFile.Close()
		return nil, xfmt.Errorf("start server: %w", err)
	}
	return cmd, nil
}

func stopServer(cmd *exec.Cmd) {
	if cmd == nil || cmd.Process == nil {
		return
	}
	signalServerProcess(cmd)
	_, _ = cmd.Process.Wait()
}

func resolveE2ESpecsDir(modulesPath string, moduleName string, pkg *sourceModulePackage) (string, error) {
	if pkg == nil || pkg.E2E == nil || strings.TrimSpace(pkg.E2E.Specs) == "" {
		return "", xfmt.Errorf("%s", testsemantics.ModuleNoE2ESpecsMessage(moduleName))
	}
	specsRel := filepath.Clean(strings.TrimSpace(pkg.E2E.Specs))
	if specsRel == "." || filepath.IsAbs(specsRel) || specsRel == ".." || strings.HasPrefix(specsRel, ".."+string(filepath.Separator)) {
		return "", xfmt.Errorf("invalid package.json choysum.e2e.specs for %q: %q", moduleName, pkg.E2E.Specs)
	}
	return filepath.Join(modulesPath, pkg.DirName, specsRel), nil
}
func discoverE2ESpecFiles(specsDir string) ([]string, error) {
	specFiles := make([]string, 0)
	if err := filepath.WalkDir(specsDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		name := strings.ToLower(d.Name())
		if strings.HasSuffix(name, ".spec.ts") || strings.HasSuffix(name, ".spec.js") {
			specFiles = append(specFiles, path)
		}
		return nil
	}); err != nil {
		return nil, err
	}
	sort.Strings(specFiles)
	return specFiles, nil
}

// uniqueScenarioFixtureModules dedupes fixture modules for one scenario run
// while preserving closure order.
func uniqueScenarioFixtureModules(fixtureClosure []string) []string {
	unique := make([]string, 0, len(fixtureClosure))
	seen := map[string]bool{}
	for _, mod := range fixtureClosure {
		if mod == "" || seen[mod] {
			continue
		}
		seen[mod] = true
		unique = append(unique, mod)
	}
	return unique
}

// filterE2ESpecsByArgs applies non-flag SpecFilterArgs as path/name filters.
// Flag-looking args (leading '-') are returned as passthrough and ignored by the host.
func filterE2ESpecsByArgs(specFiles []string, filterArgs []string) (filtered []string, passthrough []string) {
	var patterns []string
	for _, arg := range filterArgs {
		arg = strings.TrimSpace(arg)
		if arg == "" {
			continue
		}
		if strings.HasPrefix(arg, "-") {
			passthrough = append(passthrough, arg)
			continue
		}
		patterns = append(patterns, arg)
	}
	if len(patterns) == 0 {
		return append([]string(nil), specFiles...), passthrough
	}
	for _, file := range specFiles {
		base := filepath.Base(file)
		for _, pat := range patterns {
			patBase := filepath.Base(pat)
			if file == pat || base == pat || base == patBase || strings.Contains(file, pat) {
				filtered = append(filtered, file)
				break
			}
			// Positional filter args may be regexes against the full path.
			if re, err := regexp.Compile(pat); err == nil && re.MatchString(file) {
				filtered = append(filtered, file)
				break
			}
		}
	}
	return filtered, passthrough
}

func waitForHTTP200(ctx context.Context, url string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	client := &http.Client{Timeout: 2 * time.Second}
	for time.Now().Before(deadline) {
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		resp, err := client.Do(req)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == 200 {
				return nil
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
	return xfmt.Errorf("timeout waiting for %s", url)
}

func includeLogTail(err error, logPath string) error {
	tail := readLogTail(logPath, 32*1024)
	if tail == "" {
		return err
	}
	return xfmt.Errorf("%w\n--- server log tail ---\n%s", err, tail)
}

func readLogTail(path string, maxBytes int64) string {
	f, err := e2eOsOpen(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	st, err := e2eFileStat(f)
	if err != nil {
		return ""
	}
	start := st.Size() - maxBytes
	if start < 0 {
		start = 0
	}
	if _, err := e2eFileSeek(f, start, 0); err != nil {
		return ""
	}
	b := strings.Builder{}
	s := bufio.NewScanner(f)
	for s.Scan() {
		b.WriteString(s.Text())
		b.WriteString("\n")
	}
	return b.String()
}

func writeRuntime(path string, info runtimeInfo) {
	b, _ := json.MarshalIndent(info, "", "  ")
	_ = os.WriteFile(path, b, 0o644)
}

func pickFreePort() (int, error) {
	ln, err := e2eNetListen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, xfmt.Errorf("listen :0: %w", err)
	}
	defer ln.Close()
	addr := ln.Addr().(*net.TCPAddr)
	return addr.Port, nil
}

func randHex(nBytes int) string {
	b := make([]byte, nBytes)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func resolveRuntimeLogLevel(explicit string, verbose bool) (string, error) {
	level := strings.ToLower(strings.TrimSpace(explicit))
	if level == "" {
		if verbose {
			return "debug", nil
		}
		return "warn", nil
	}
	switch level {
	case "debug", "info", "warn", "error":
		return level, nil
	default:
		return "", xfmt.Errorf("e2e: invalid runtime log level %q (expected debug|info|warn|error)", explicit)
	}
}

// --- source package parsing + scenario resolution ---

type sourceModulePackage struct {
	Name             string              `json:"name"`
	Dependencies     map[string]string   `json:"dependencies"`
	PeerDependencies map[string]string   `json:"peerDependencies"`
	Choysum          sourceModuleChoysum `json:"choysum"`
	Depends          []string            `json:"-"`
	E2E              *packageE2E         `json:"-"`
	RawPath          string              `json:"-"`
	DirName          string              `json:"-"`
}

type sourceModuleChoysum struct {
	Depends []string    `json:"depends"`
	E2E     *packageE2E `json:"e2e"`
}

type packageE2E struct {
	Specs string `json:"specs"`
	// HostModules are extra install roots for browser e2e only (not product depends).
	// Example: meta specs that login through /web use ["auth","web"].
	HostModules []string                `json:"hostModules"`
	Scenarios   map[string]packageScene `json:"scenarios"`
}

type packageScene struct {
	Extends    string            `json:"extends"`
	Fixtures   []string          `json:"fixtures"`
	BackendEnv map[string]string `json:"backendEnv"`
}

func discoverSourcePackages(modulesPath string) (map[string]*sourceModulePackage, error) {
	entries, err := os.ReadDir(modulesPath)
	if err != nil {
		return nil, xfmt.Errorf("read modules dir: %w", err)
	}
	out := map[string]*sourceModulePackage{}
	for _, ent := range entries {
		if !ent.IsDir() {
			continue
		}
		name := ent.Name()
		packagePath := filepath.Join(modulesPath, name, "package.json")
		b, err := e2eOsReadFile(packagePath)
		if err != nil {
			continue
		}
		var m sourceModulePackage
		if err := json.Unmarshal(b, &m); err != nil {
			return nil, xfmt.Errorf("parse %s: %w", packagePath, err)
		}
		m.RawPath = packagePath
		m.DirName = name
		m.Depends = m.Choysum.Depends
		m.E2E = m.Choysum.E2E
		// Module identity for dependency resolution is the module directory name.
		// package.json name is treated as metadata and is not used as the key.
		out[name] = &m
	}
	return out, nil
}

func topoClosure(target string, packages map[string]*sourceModulePackage) ([]string, error) {
	return topoClosureRoots([]string{target}, packages)
}

// e2eHostModules returns deduped choysum.e2e.hostModules, skipping empties and the
// target module name when callers pass it separately.
func e2eHostModules(pkg *sourceModulePackage) []string {
	if pkg == nil || pkg.E2E == nil || len(pkg.E2E.HostModules) == 0 {
		return nil
	}
	out := make([]string, 0, len(pkg.E2E.HostModules))
	seen := map[string]bool{}
	for _, name := range pkg.E2E.HostModules {
		name = strings.TrimSpace(name)
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		out = append(out, name)
	}
	return out
}

// e2eRuntimeClosure is the product depends closure of target plus each e2e
// hostModules root. Used for auth enablement, fixtures, and backendEnv merge.
func e2eRuntimeClosure(target string, hostModules []string, packages map[string]*sourceModulePackage) ([]string, error) {
	roots := make([]string, 0, 1+len(hostModules))
	roots = append(roots, target)
	targetName := strings.TrimSpace(target)
	for _, host := range hostModules {
		host = strings.TrimSpace(host)
		if host == "" || host == targetName {
			continue
		}
		if packages[host] == nil {
			return nil, xfmt.Errorf("e2e hostModules: unknown module %q", host)
		}
		roots = append(roots, host)
	}
	return topoClosureRoots(roots, packages)
}

func topoClosureRoots(roots []string, packages map[string]*sourceModulePackage) ([]string, error) {
	vis := map[string]int{} // 0=unseen,1=visiting,2=done
	order := []string{}
	var dfs func(string) error
	dfs = func(n string) error {
		s := strings.TrimSpace(n)
		if s == "" {
			return nil
		}
		st := vis[s]
		if st == 2 {
			return nil
		}
		if st == 1 {
			return xfmt.Errorf("depends cycle detected at %s", s)
		}
		m := packages[s]
		if m == nil {
			return xfmt.Errorf("missing dependency %q", s)
		}
		vis[s] = 1
		for _, dep := range m.Depends {
			dep = strings.TrimSpace(dep)
			if dep == "" {
				continue
			}
			if err := dfs(dep); err != nil {
				return err
			}
		}
		vis[s] = 2
		order = append(order, s)
		return nil
	}
	for _, root := range roots {
		if err := dfs(root); err != nil {
			return nil, err
		}
	}
	return order, nil
}

func resolveScenarioFixtures(m *sourceModulePackage, scenario string) ([]string, bool, error) {
	if m == nil || m.E2E == nil || len(m.E2E.Scenarios) == 0 {
		return nil, false, nil
	}
	if _, ok := m.E2E.Scenarios[scenario]; !ok {
		// Scenario missing for this module: allowed (skip fixtures).
		return nil, false, nil
	}

	seen := map[string]bool{}
	var walk func(name string) ([]string, error)
	walk = func(name string) ([]string, error) {
		if seen[name] {
			return nil, xfmt.Errorf("scenario extends cycle: %s", name)
		}
		sc, ok := m.E2E.Scenarios[name]
		if !ok {
			// Parent scenario missing: disallowed.
			return nil, xfmt.Errorf("scenario %q extends missing parent scenario %q", scenario, name)
		}
		seen[name] = true
		fixtures := []string{}
		if strings.TrimSpace(sc.Extends) != "" {
			parent := strings.TrimSpace(sc.Extends)
			pf, err := walk(parent)
			if err != nil {
				return nil, err
			}
			fixtures = append(fixtures, pf...)
		}
		for _, f := range sc.Fixtures {
			f = filepath.Clean(strings.TrimSpace(f))
			if f == "" || f == "." {
				continue
			}
			if filepath.IsAbs(f) || f == ".." || strings.HasPrefix(f, ".."+string(filepath.Separator)) {
				return nil, xfmt.Errorf("invalid fixture path %q", f)
			}
			fixtures = append(fixtures, f)
		}
		return fixtures, nil
	}

	paths, err := walk(scenario)
	if err != nil {
		return nil, true, err
	}
	return paths, true, nil
}

var (
	backendEnvKeyPattern   = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
	reservedBackendEnvKeys = map[string]struct{}{
		"CHOYSUM_E2E_SKIP_RELOAD":           {},
		"CHOYSUM_E2E_SKIP_INDEX_STALE_SYNC": {},
	}
)

// validateBackendEnvKey rejects empty/whitespace-padded keys, non-env names, and
// stabilizer keys the runner always writes into generated backendEnv.
func validateBackendEnvKey(key string) error {
	trimmed := strings.TrimSpace(key)
	if trimmed == "" {
		return xfmt.Errorf("invalid backendEnv key %q", key)
	}
	if trimmed != key || !backendEnvKeyPattern.MatchString(trimmed) {
		return xfmt.Errorf("invalid backendEnv key %q", key)
	}
	if _, reserved := reservedBackendEnvKeys[trimmed]; reserved {
		return xfmt.Errorf("backendEnv key %q is reserved for the e2e runner", trimmed)
	}
	return nil
}

// resolveScenarioBackendEnv merges choysum.e2e.scenarios.<name>.backendEnv along
// the scenario extends chain for one module. Parent keys apply first; the child
// scenario overrides colliding keys. Missing scenarios yield an empty map.
// Callers that need the full run env should merge across the depends closure
// (later modules override earlier ones; the target wins last).
func resolveScenarioBackendEnv(m *sourceModulePackage, scenario string) (map[string]string, error) {
	if m == nil || m.E2E == nil || len(m.E2E.Scenarios) == 0 {
		return nil, nil
	}
	if _, ok := m.E2E.Scenarios[scenario]; !ok {
		return nil, nil
	}

	seen := map[string]bool{}
	var walk func(name string) (map[string]string, error)
	walk = func(name string) (map[string]string, error) {
		if seen[name] {
			return nil, xfmt.Errorf("scenario extends cycle: %s", name)
		}
		sc, ok := m.E2E.Scenarios[name]
		if !ok {
			return nil, xfmt.Errorf("scenario %q extends missing parent scenario %q", scenario, name)
		}
		seen[name] = true
		out := map[string]string{}
		if parent := strings.TrimSpace(sc.Extends); parent != "" {
			parentEnv, err := walk(parent)
			if err != nil {
				return nil, err
			}
			for k, v := range parentEnv {
				out[k] = v
			}
		}
		for k, v := range sc.BackendEnv {
			if err := validateBackendEnvKey(k); err != nil {
				return nil, xfmt.Errorf("scenario %q: %w", name, err)
			}
			if strings.ContainsRune(v, 0) {
				return nil, xfmt.Errorf("scenario %q: backendEnv key %q contains a NUL byte", name, k)
			}
			out[k] = v
		}
		return out, nil
	}
	return walk(scenario)
}

// formatBackendEnvYAML renders scenario backendEnv entries as YAML map lines
// (two-space indent, quoted values) with stable key order.
func formatBackendEnvYAML(env map[string]string) string {
	if len(env) == 0 {
		return ""
	}
	keys := make([]string, 0, len(env))
	for k := range env {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	for _, k := range keys {
		fmt.Fprintf(&b, "  %q: %q\n", k, env[k])
	}
	return b.String()
}

// NOTE: module-scoped E2E intentionally does not depend on any runtime setup endpoint.
